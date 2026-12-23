/* One monitor handle and a separate, non-exclusive initiator. LG's EIM
 * retains its logical addresses and still handles all normal remote keys.
 * stdin: ? read, + or - one tap, 3/6/7/8 repeated downs at 200 ms, x cancel.
 * stdout: pairs of bytes. L unsolicited status, R requested status, K key,
 * D release sent, E failed. The status byte includes mute in bit 7. */
#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <fcntl.h>
#include <linux/cec.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/ioctl.h>

/* The 32-bit helper must issue the same ioctls as the AArch64 C1 probe. */
_Static_assert(CEC_S_MODE == 0x40046109 && CEC_TRANSMIT == 0xc0386105 &&
               CEC_RECEIVE == 0xc0386106, "unexpected Linux CEC ABI");

static int event(char type, unsigned char value) {
    unsigned char pair[2] = {type, value};
    return write(1, pair, 2) == 2 ? 0 : -1;
}

static int64_t millis(void) {
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts)) return -1;
    return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

static int transmit(int fd, struct cec_msg *m) {
    return ioctl(fd, CEC_TRANSMIT, m) == 0 && (m->tx_status & CEC_TX_STATUS_OK);
}

/* A requested reply can also arrive on the monitor handle. */
static int query(int fd, uint64_t *reply_ts) {
    struct cec_msg m = {.len=2, .msg={0x05, 0x71}, .reply=0x7a, .timeout=1500};
    if (!transmit(fd, &m) || m.rx_status != CEC_RX_STATUS_OK ||
        m.len != 3 || m.msg[0] != 0x50 || m.msg[1] != 0x7a || (m.msg[2] & 127) > 100)
        return event('E', 0);
    *reply_ts = m.rx_ts;
    return event('R', m.msg[2]);
}

/* The monitor also receives our own transmissions. Match kernel timestamps
 * so a real key of the same kind still stops automatic changes. */
static int drain(int mon, uint64_t *own, uint64_t *reply_ts) {
    int interrupted = 0;
    for (;;) {
        struct cec_msg m = {0};
        if (ioctl(mon, CEC_RECEIVE, &m) < 0)
            return errno == EAGAIN ? interrupted : -1;
        if (m.len < 2) continue;
        if ((m.msg[0] == 0x50 || m.msg[0] == 0x5f) && m.msg[1] == 0x7a && m.len == 3) {
            if (*reply_ts && m.rx_ts == *reply_ts) { *reply_ts = 0; continue; }
            if (event('L', m.msg[2])) return -1;
            if (m.msg[2] > 100) interrupted = 1;
        }
        if (m.msg[0] == 0x05 && m.msg[1] == 0x44 && m.len == 3 &&
            m.msg[2] >= 0x41 && m.msg[2] <= 0x43) {
            if (*own && m.tx_ts == *own) { *own = 0; continue; }
            if (event('K', m.msg[2])) return -1;
            interrupted = 1;
        }
    }
}

static int press(int fd, int mon, unsigned char cmd, uint64_t *own, uint64_t *reply_ts) {
    int count = cmd == '+' || cmd == '-' ? 1 : cmd - '0';
    int ok = 1;
    for (int i = 0; i < count; ++i) {
        int64_t start = millis();
        struct cec_msg m = {.len=3, .msg={0x05, 0x44, cmd == '+' ? 0x41 : 0x42}};
        if (start < 0 || !transmit(fd, &m)) { ok = 0; break; }
        *own = m.tx_ts;
        if (i + 1 == count) break;
        for (;;) {
            struct pollfd fds[] = {{0, POLLIN, 0}, {mon, POLLIN, 0}};
            int64_t now = millis();
            if (now < start || now - start > 300) { ok = 0; break; }
            if (now - start >= 200) break;
            if (poll(fds, 2, (int)(200 - (now - start))) < 0 || fds[0].revents ||
                (fds[1].revents && drain(mon, own, reply_ts))) { ok = 0; break; }
        }
        if (!ok) break;
    }
    /* Always release, including on cancellation or a failed repeat. */
    struct cec_msg release = {.len=2, .msg={0x05, 0x45}};
    if (!transmit(fd, &release)) {
        struct cec_msg retry = {.len=2, .msg={0x05, 0x45}};
        if (!transmit(fd, &retry)) return -1;
    }
    if (drain(mon, own, reply_ts)) ok = 0;
    return event(ok ? 'D' : 'E', 0);
}

int main(int argc, char **argv) {
    /* A lost stdout reader during a hold must not prevent release. */
    signal(SIGPIPE, SIG_IGN);
    int mon = open("/dev/cec0", O_RDONLY | O_NONBLOCK);
    struct cec_caps caps = {0};
    uint32_t mode = CEC_MODE_MONITOR;
    uint64_t own = 0, reply_ts = 0;
    if (mon < 0 || ioctl(mon, CEC_S_MODE, &mode)) return 1;
    int fd = -1;
    if (!ioctl(mon, CEC_ADAP_G_CAPS, &caps) && (caps.capabilities & CEC_CAP_TRANSMIT))
        fd = open("/dev/cec0", O_RDWR);
    /* Check both handles without putting any frames on the bus. */
    if (argc == 2 && !strcmp(argv[1], "--probe"))
        return write(1, fd < 0 ? "R" : "W", 1) == 1 ? 0 : 1;
    if (argc != 1) return 1;
    for (;;) {
        struct pollfd fds[] = {{0, POLLIN, 0}, {mon, POLLIN, 0}};
        if (poll(fds, 2, -1) < 0 || (fds[1].revents & (POLLERR | POLLHUP | POLLNVAL))) return 1;
        int interrupted = drain(mon, &own, &reply_ts);
        if (interrupted < 0) return 1;
        if (!fds[0].revents) continue;
        unsigned char cmd;
        if (read(0, &cmd, 1) != 1) return 0;
        if (fd < 0) return 1;
        if (cmd == '?') {
            if (query(fd, &reply_ts)) return 1;
        } else if (cmd == '+' || cmd == '-' || cmd == '3' || cmd == '6' || cmd == '7' || cmd == '8') {
            if (interrupted ? event('E', 0) : press(fd, mon, cmd, &own, &reply_ts)) return 1;
        }
    }
}
