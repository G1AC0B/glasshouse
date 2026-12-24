/* Exercise the TV helper without opening a device or waiting on wall time. */
#define _POSIX_C_SOURCE 200809L
#include <assert.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <sys/ioctl.h>
#include <time.h>
#include <unistd.h>
#include <linux/cec.h>

enum scenario { NORMAL, CANCEL, EOF_INPUT, NO_READER, FULL_OUTPUT, BAD_MONITOR,
                BACKLOG, OTHER_KEY, MUTED, LATE, STOP, RETRY, NO_RELEASE };
static enum scenario scenario;
static int elapsed, presses, releases, reads, nonblocking;
static char result;

static int fake_time(clockid_t id, struct timespec *ts) {
    assert(id == CLOCK_MONOTONIC);
    ts->tv_sec = elapsed / 1000;
    ts->tv_nsec = elapsed % 1000 * 1000000L;
    return 0;
}

static int fake_poll(struct pollfd *fds, nfds_t count, int timeout) {
    assert(count == 3);
    if (timeout < 0) {
        fds[0].revents = presses ? POLLHUP : POLLIN;
    } else if (scenario == CANCEL) {
        assert(timeout == 0);
        fds[0].revents = POLLIN;
    } else if (scenario == EOF_INPUT) fds[0].revents = POLLHUP;
    else if (scenario == NO_READER) fds[2].revents = POLLERR;
    else if (scenario == BAD_MONITOR) fds[1].revents = POLLERR;
    else if (scenario == FULL_OUTPUT || scenario == BACKLOG || scenario == OTHER_KEY || scenario == MUTED)
        fds[1].revents = POLLIN;
    else { elapsed += timeout; return 0; }
    return 1;
}

static int fake_ioctl(int fd, unsigned long op, void *arg) {
    struct cec_msg *m = arg;
    if (op == CEC_S_MODE) return 0;
    if (op == CEC_ADAP_G_CAPS) {
        ((struct cec_caps *)arg)->capabilities = CEC_CAP_TRANSMIT;
        return 0;
    }
    if (op == CEC_RECEIVE) {
        assert(fd == 3);
        if (presses && !releases && (!reads || scenario == BACKLOG)) {
            assert(++reads <= 128);
            m->len = 3;
            m->rx_status = CEC_RX_STATUS_OK;
            m->msg[0] = scenario == OTHER_KEY ? 5 : 0x50;
            m->msg[1] = scenario == OTHER_KEY ? 0x44 : 0x7a;
            m->msg[2] = scenario == OTHER_KEY ? 0x41 : scenario == MUTED ? 0x95 : 21;
            return 0;
        }
        errno = EAGAIN;
        return -1;
    }
    assert(op == CEC_TRANSMIT && fd == 4 && m->msg[0] == 5);
    if (m->msg[1] == 0x44) {
        assert(m->len == 3 && m->msg[2] == 0x42);
        assert(elapsed == presses * 200);
        presses++;
        elapsed += scenario == CANCEL ? 210 : scenario == LATE ? 301 : 90;
        if (scenario == STOP) raise(SIGTERM);
    } else {
        assert(m->len == 2 && m->msg[1] == 0x45);
        releases++;
        if (scenario == NO_RELEASE || (scenario == RETRY && releases == 1)) return -1;
    }
    m->tx_status = CEC_TX_STATUS_OK;
    return 0;
}

static int fake_flags(int cmd, int flags) {
    if (cmd == F_SETFL) nonblocking = flags & O_NONBLOCK;
    return 0;
}

static int fake_event(const unsigned char *data, size_t size) {
    assert(size == 2 && nonblocking);
    if (scenario == FULL_OUTPUT) { errno = EAGAIN; return -1; }
    result = data[0];
    return 2;
}

#define main helper
#define poll fake_poll
#define ioctl fake_ioctl
#define clock_gettime fake_time
#define open(path, flags) ((flags) == O_RDWR ? 4 : 3)
#define read(fd, data, size) (*(data) = '3', 1)
#define write(fd, data, size) fake_event((const unsigned char *)(data), size)
#define fcntl(fd, ...) fake_flags_args(__VA_ARGS__, 0)
#define fake_flags_args(cmd, flags, ...) fake_flags(cmd, flags)
#include "cecvolume.c"
#undef main

static volatile sig_atomic_t stopped;
static void terminate(int sig) { stopped = sig; }

static void check(enum scenario test, int keys, int ups, char last, int failure) {
    scenario = test;
    elapsed = presses = releases = reads = nonblocking = result = 0;
    assert(helper(1, NULL) == failure);
    assert(presses == keys && releases == ups && result == last);
}

int main(void) {
    signal(SIGTERM, terminate);
    check(NORMAL, 3, 1, 'D', 0);
    check(CANCEL, 1, 1, 'E', 0);
    check(EOF_INPUT, 1, 1, 'E', 0);
    check(NO_READER, 1, 1, 0, 1);
    check(FULL_OUTPUT, 1, 1, 0, 1);
    check(BAD_MONITOR, 1, 1, 0, 1);
    check(BACKLOG, 1, 1, 'L', 1);
    check(OTHER_KEY, 1, 1, 'E', 0);
    check(MUTED, 1, 1, 'E', 0);
    check(LATE, 1, 1, 'E', 0);
    check(STOP, 1, 1, 'E', 0);
    assert(stopped == SIGTERM);
    check(RETRY, 3, 2, 'D', 0);
    check(NO_RELEASE, 3, 2, 0, 1);
    puts("CEC hold and release tests passed");
    return 0;
}
