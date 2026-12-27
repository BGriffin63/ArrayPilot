# ArrayPilot 0.3 maintenance guide

Open **Dashboard → Management** for the selected server. The Community Applications install supports **Check startup** and **Check storage** with your existing Unraid API key. A Viewer key is sufficient for read-only diagnostics where the Unraid version exposes the corresponding data.

- **Check startup** lists running and stopped Docker containers configured for autostart. It also shows current VM states where available. A configured host helper adds VM autostart and boot-plugin registration checks.
- **Check storage** reports array state, capacity, parity activity and reported disk errors. Investigate unavailable data and warnings in Unraid.
- **Full reboot** is an opt-in workflow for a separately hosted controller. Allow enough time for Unraid's shutdown and Docker startup delays. Start the first hardware test on a non-production Unraid host during a maintenance window.

## Full reboot setup

Stopping the array stops Docker, shuts down or hibernates VMs, and unmounts array storage. Run the controller on an independent Linux machine or on a VM on a different physical host, with its own storage for `/app/data`. The ArrayPilot container installed on the target Unraid host can continue to serve as a dashboard. [Unraid array documentation](https://docs.unraid.net/go/storage-management/)

1. Deploy one ArrayPilot controller instance. Set `ARRAYPILOT_ADMIN_PASSWORD` and serve the controller over HTTPS on a trusted management network. Configure the target's WebGUI URL with a certificate the controller verifies. For a private CA, mount the CA bundle read-only and set `NODE_EXTRA_CA_CERTS` to its container path. Keep the target's self-signed override off.
2. Give the target a dedicated API key with the Viewer role and `ARRAY:UPDATE_ANY` where supported. The preflight checks that the live API reports array-update permission. Review the key's effective permissions on the target. [Unraid's API key guide](https://docs.unraid.net/API/programmatic-api-key-management/)
3. On the target, place [maintenance.php](../deploy/unraid/maintenance.php) at `/boot/config/arraypilot/maintenance.php`. Review the file and keep the flash path under administrator control. This helper reads kernel boot identity, live array status, libvirt autostart and Unraid's plugin registration markers. Its only write operation is the normal Unraid reboot command after a clean array stop, bound to that boot and locked against repetition. Verify `/usr/bin/php` and `/sbin/reboot` on your lab target.
4. Generate a dedicated SSH keypair on the controller. Add only its public key to the target root account's persistent authorized keys, prefixed with the restrictions below. Replace `CONTROLLER_IP` with the controller's source LAN IP as seen by Unraid, and replace the public-key portion with the generated `.pub` value. Keep shell access, forwarding and other keys separate from this credential. Limit the target's SSH access to your management network.

   ```text
   restrict,from="CONTROLLER_IP",command="/usr/bin/php /boot/config/arraypilot/maintenance.php" ssh-ed25519 PUBLIC_KEY arraypilot-maintenance
   ```

5. Verify the SSH host key fingerprint from the target's trusted console. For the commonly used Ed25519 host key, `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` shows the `SHA256:` fingerprint. Put that fingerprint and the controller-local key path in a JSON file mounted read-only. The private key needs to be readable by the ArrayPilot process (UID 1000 in the image). Keep the key and file access limited to the controller operator and service identity.

   ```json
   {
     "controllerOffHost": true,
     "targetOrigin": "https://your-unraid-webgui.example:4433",
     "sshPort": 22,
     "hostKeySha256": "SHA256:REPLACE_WITH_VERIFIED_HOST_KEY_FINGERPRINT",
     "privateKeyFile": "/run/arraypilot-maintenance/id_ed25519"
   }
   ```

   Use your actual HTTPS scheme, host and port. `targetOrigin` must exactly match the server base URL saved in ArrayPilot, without a trailing slash or path. SSH connects to that same hostname on `sshPort`. Set `ARRAYPILOT_REBOOT_CONFIG=/run/arraypilot-maintenance/reboot.json` on the **independent controller** and mount the files at the indicated paths. One target per controller is supported in 0.3. For the repository's Compose deployment, add this to a separate Compose override file on the controller:

   ```yaml
   services:
     app:
       environment:
         ARRAYPILOT_REBOOT_CONFIG: /run/arraypilot-maintenance/reboot.json
       volumes:
         - /srv/arraypilot-maintenance:/run/arraypilot-maintenance:ro
   ```

6. Open **Management → Run reboot preflight**. Verify the target name and each expected container, VM and plugin in the report. Preflight is read-only. Before your lab run, confirm there are no backups, migrations or other jobs relying on the array and that you have console access to the target. Type the exact server name and click **Reboot** when ready. You can close the browser while the controller works. Reopen Management to see its recorded checkpoints.

## Q&A

**What counts as success?** The controller observes a stopped array, a different Linux kernel boot ID, a reachable Unraid API, an active array, running autostart Docker containers and VMs, and fresh registration markers for the expected boot plugins. Plugin registration confirms loading at boot. Check a plugin's own dashboard or logs for its service health. Container and VM status confirms they are running. Check application-specific readiness separately.

**What if Unraid starts the array on its own?** The workflow waits for native autostart. If the array remains stopped and health checks pass, it sends one API start request. Unraid retains control of Docker and VM startup order and delay.

**What if the controller or target becomes unavailable?** ArrayPilot records its checkpoints on controller storage before each disruptive request. A restarted controller marks unfinished runs as needing attention. Commands are never replayed automatically. Inspect the target's Main tab and syslog or use its independent console before trying again. A request whose response is lost can still have taken effect.

**What if a startup item is missing?** Review the listed items under the latest reboot run. Check Unraid's Docker, VMs or Plugins tab and logs. Manually review dependencies and startup settings before restarting a failed workload. ArrayPilot waits up to ten minutes for the recorded startup set after array start.

**What if preflight says state or permission cannot be verified?** Confirm the API version and key, the helper installation and SSH host fingerprint, and whether the array is stable. The helper needs independent, readable live array state and startup inventories. The workflow stops when required data is missing. A disabled VM service must be detectable in the Unraid configuration.

**How do I remove reboot access?** Remove the dedicated key from the target's authorized keys and unset `ARRAYPILOT_REBOOT_CONFIG` on the independent controller. The default dashboard diagnostics will remain available.

## QA checklist

- Run `npm run lint`, `npm run test:maintenance`, `npm run test:simulator`, `npm run build` and the browser smoke test. The integration test uses an isolated data directory and a loopback Unraid simulator.
- In Community Applications, update ArrayPilot, sign in with the existing password, and verify the selected server and activity history are still present.
- Run Startup Readiness and Storage Health with a Viewer key. Confirm the reboot control is disabled on the on-host install. Inspect reports for visibility and readable statuses at mobile widths.
- On separate lab hardware, verify the registered startup set before reboot. Test with native array autostart enabled and disabled. Verify a new boot ID, a started array, and results for each expected Docker container, VM and plugin.
- Test a refused stop, an unreachable target, an invalid SSH fingerprint, a failed workload and a controller restart on the lab instance. Check the recorded checkpoint before any manual follow-up.
