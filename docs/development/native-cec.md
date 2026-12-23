# Experimental Linux CEC reader

The optional helper needs a Linux CEC adapter at `/dev/cec0` with monitor mode. It uses two non-exclusive handles and leaves LG's logical addresses, physical address and follower alone. It assumes TV address 0 and audio system address 5. The probes ran on a C1 with an AArch64 kernel.

The Homebrew Channel IPK includes `bin/cecvolume`, a static 32-bit ARM executable. The TV kernel must support 32-bit ARM programs and CEC ioctls. The build checks that the ioctl numbers match the AArch64 probes. A matching number alone does not establish that the driver accepts a 32-bit caller.

Set `"nativeCec": true` in the TV's existing `/var/lib/tvweb/config.json`, restart Glasshouse and enable **Show the sound system's volume** under **Audio**. This explicitly selects the adapter over the log or Sonos. The helper requests the level on entering ARC and then listens for changes. The same code as for the LG log estimates levels between reports. First verify the displayed volume and mute with the usual remote.

To try the web slider, also set `"adaptiveCecVolume": true` and restart. The controller checks the receiver’s replies before and after each movement. An estimated level on the bar never triggers a press. Start with a small decrease. A hold can move farther than requested. Keep the remote handy. The target is approximate and commands take time. Upward changes use individual taps. Removing the two keys and restarting restores the original source selection.

## Deploying from source

For an SSH deployment without the packaged helper, run these commands from the checkout root after deploying the server. Replace `TV` with the TV's address. The temporary filename lets a running reader finish with the old binary. Restart Glasshouse after configuring the reader.

```sh
python3 -m pip install ziglang==0.14.1
python3 native/cecvolume/build.py
ssh root@TV 'mkdir -p /var/lib/tvweb/bin'
scp -O dist/cecvolume root@TV:/var/lib/tvweb/bin/cecvolume.new
ssh root@TV 'cd /var/lib/tvweb/bin && chmod 755 cecvolume.new && mv -f cecvolume.new cecvolume'
```
