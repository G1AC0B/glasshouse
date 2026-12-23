# Experimental Linux CEC reader

The optional helper needs a Linux CEC adapter at `/dev/cec0` with monitor mode. It uses a read-only monitor and, where supported, a separate non-exclusive initiator and leaves LG's logical addresses, physical address and follower alone. It assumes TV address 0 and audio system address 5. The probes ran on a C1 with an AArch64 kernel.

The Homebrew Channel IPK includes `bin/cecvolume`, a static 32-bit ARM executable. The TV kernel must support 32-bit ARM programs and CEC ioctls. The build checks that the ioctl numbers match the AArch64 probes. A matching number alone does not establish that the driver accepts a 32-bit caller.

Glasshouse runs `bin/cecvolume --probe` when the helper and device exist. The probe opens the monitor, checks transmit support and tries to open an initiator without sending a frame. It returns `R` for monitoring alone or `W` for both. Glasshouse caches a successful probe until the helper fails or a path disappears. It checks for a late device or LG log every ten seconds and waits a minute before retrying a failed probe.

Turn on **Show the sound system's volume** under **Audio**. Glasshouse uses a paired Sonos first, then the LG log, then the monitor. A paired Sonos keeps priority during network outages. Removing it restores CEC selection. When following the monitor over ARC, Glasshouse requests the initial level if the adapter can transmit. Otherwise the first audio status report supplies the level. The same code estimates levels between reports for both CEC sources. Check the displayed volume and mute with the usual remote.

**Adaptive volume slider (experimental)** requires a writable adapter. On a TV with a log, the log still supplies the displayed level and the helper checks movements independently. An estimated level on the bar never triggers a press. Start with a small decrease and keep the remote handy. A hold can move farther than requested. The controller starts from a real reading at most two seconds old or requests a fresh one. A single tap waits up to 900 ms after release for its report before asking. Once it learns the step, it can send up to three separate taps before checking again. Only decreases use holds.

## Cancelling a hold

The helper checks for cancellation before each repeat, even if the previous transmission took the full 200 ms interval. It defers SIGTERM, SIGINT and SIGHUP until it has attempted release. A stalled output pipe, a monitor error or 64 consecutive frames without an empty queue stops the helper after release. A failed release gets one retry. A disconnected adapter, a blocked kernel call or SIGKILL can still prevent delivery.

## Deploying from source

For an SSH deployment without the packaged helper, run these commands from the checkout root after deploying the server. Replace `TV` with the TV's address. The temporary filename lets a running reader finish with the old binary. Reopen the Audio tab once Glasshouse detects the helper.

```sh
python3 -m pip install ziglang==0.14.1
python3 native/cecvolume/build.py
ssh root@TV 'mkdir -p /var/lib/tvweb/bin'
scp -O dist/cecvolume root@TV:/var/lib/tvweb/bin/cecvolume.new
ssh root@TV 'cd /var/lib/tvweb/bin && chmod 755 cecvolume.new && mv -f cecvolume.new cecvolume'
```
