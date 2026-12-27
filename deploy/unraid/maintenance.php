<?php
declare(strict_types=1);

// Run only as an OpenSSH forced command using a dedicated restricted key.
function settings(string $path): ?array {
    if (!is_readable($path)) return null;
    $values = parse_ini_file($path, false, INI_SCANNER_RAW);
    return is_array($values) ? $values : null;
}

function array_state(?array $vars): string {
    $device = strtoupper(trim($vars['mdState'] ?? ''));
    $filesystem = strtoupper(trim($vars['fsState'] ?? ''));
    if ($device === 'STARTED' && $filesystem === 'STARTED') return 'started';
    if ($device === 'STOPPED' && $filesystem === 'STOPPED') return 'stopped';
    return 'transitioning';
}

function disk_degraded(?array $vars): ?bool {
    foreach (['mdNumDisabled', 'mdNumInvalid', 'mdNumMissing'] as $key) {
        if (!isset($vars[$key]) || !ctype_digit($vars[$key])) return null;
        if ((int)$vars[$key] > 0) return true;
    }
    return false;
}

function plugins(string $dir): ?array {
    if (!is_dir($dir) || !is_readable($dir)) return null;
    $files = glob($dir . '/*.plg');
    if ($files === false) return null;
    return array_values(array_map('basename', array_filter($files, 'is_file')));
}

function startup_vms(): ?array {
    $config = settings('/boot/config/domain.cfg');
    if (in_array(strtolower($config['SERVICE'] ?? ''), ['disable', 'disabled', 'no'], true)) return [];
    if (!is_executable('/usr/bin/virsh')) return null;
    $lines = [];
    exec('/usr/bin/timeout 4 /usr/bin/virsh --connect qemu:///system list --all --autostart --name 2>/dev/null', $lines, $code);
    return $code === 0 ? array_values(array_filter($lines, static fn($line) => $line !== '')) : null;
}

$bootId = trim((string)file_get_contents('/proc/sys/kernel/random/boot_id'));
$command = getenv('SSH_ORIGINAL_COMMAND');
$vars = settings('/var/local/emhttp/var.ini');
$resync = isset($vars['mdResync']) && ctype_digit($vars['mdResync']) ? (int)$vars['mdResync'] > 0 : null;
$degraded = disk_degraded($vars);

if ($command === 'arraypilot-status') {
    $docker = settings('/boot/config/docker.cfg');
    $enabled = strtolower($docker['DOCKER_ENABLED'] ?? '');
    echo json_encode([
        'protocol' => 1,
        'bootId' => $bootId,
        'hostname' => gethostname(),
        'array' => array_state($vars),
        'resync' => $resync,
        'degraded' => $degraded,
        'dockerEnabled' => match ($enabled) { 'yes' => true, 'no' => false, default => null },
        'startupVms' => array_state($vars) === 'started' ? startup_vms() : null,
        'startupPlugins' => plugins('/boot/config/plugins'),
        'loadedPlugins' => plugins('/var/log/plugins'),
    ], JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE), "\n";
    exit(0);
}

if ($bootId !== '' && $command === 'arraypilot-reboot ' . $bootId &&
    array_state($vars) === 'stopped' && $resync === false && $degraded === false &&
    is_executable('/sbin/reboot') && @mkdir('/run/arraypilot-reboot.lock', 0700)) {
    // Keep the lock until the kernel reboots. A failure requires operator review.
    passthru('/sbin/reboot', $code);
    exit($code);
}

fwrite(STDERR, "Maintenance command refused. Check the original boot ID, stopped array, and health.\n");
exit(1);
