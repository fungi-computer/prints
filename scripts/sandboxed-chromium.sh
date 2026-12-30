#!/bin/sh
# Enable Chromium's renderer sandbox inside a proof's network namespace.
# SwiftShader's GPU process is NOT sandboxed; this does not hide host files.
#
# launchIsolatedChromium runs the browser as that namespace's root, and Chromium
# refuses to sandbox root. A block-out page runs a scene nobody has vetted, so
# instead of --no-sandbox this steps back to an ordinary user first.
# BLOCKOUT_CHROMIUM names the real browser.
exec unshare --user --map-user=1000 --map-group=1000 -- "$BLOCKOUT_CHROMIUM" "$@"
