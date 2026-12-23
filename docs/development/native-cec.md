# Experimental Linux CEC reader

The optional helper needs a Linux CEC adapter at `/dev/cec0` with monitor mode. It uses two non-exclusive handles and leaves LG's logical addresses, physical address and follower alone. It assumes TV address 0 and audio system address 5. The probes ran on a C1 with an AArch64 kernel.

Build from the checkout root with a Linux cross compiler and Linux UAPI headers for the TV. For example, on a Debian build host with `gcc-aarch64-linux-gnu` and `libc6-dev-arm64-cross` installed:

```sh
mkdir -p dist
aarch64-linux-gnu-gcc -std=gnu99 -Wall -Wextra -Werror -Os -static -s \
  native/cecvolume/cecvolume.c -o dist/cecvolume
```

Deploy this branch first. The helper is installed separately from the server and is not included in the IPK. For a TV with a 64-bit ARM kernel:

```sh
ssh root@TV 'mkdir -p /var/lib/tvweb/bin'
scp -O dist/cecvolume root@TV:/var/lib/tvweb/bin/cecvolume
ssh root@TV 'chmod 755 /var/lib/tvweb/bin/cecvolume'
```

Set `"nativeCec": true` in the TV's existing `/var/lib/tvweb/config.json`, restart Glasshouse and enable **Show the sound system's volume** under **Audio**. This explicitly selects the adapter over the log or Sonos. The helper requests the level on entering ARC and then listens for changes. The same code as for the LG log estimates levels between reports. First verify the displayed volume and mute with the usual remote.

To try the web slider, also set `"adaptiveCecVolume": true` and restart. The controller checks the receiver’s replies before and after each movement. An estimated level on the bar never triggers a press. Start with a small decrease. A hold can move farther than requested. Keep the remote handy. The target is approximate and commands take time. Upward changes use individual taps. Removing the two keys and restarting restores the original source selection.
