<?php
declare(strict_types=1);

/** Issue temporary relay credentials; the Cloudflare API token never leaves this server. */
function cloudflare_ice_servers(string $identity): array
{
    $file = (string)config('cloudflare_turn_config');
    $secret = json_decode((string)file_get_contents($file), true, 512, JSON_THROW_ON_ERROR);
    if (!preg_match('/^[a-f0-9]{32}$/', (string)($secret['keyId'] ?? '')) || empty($secret['apiToken'])) {
        throw new RuntimeException('TURN provider configuration is invalid');
    }
    $dir = dirname($file) . '/turn-cache';
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new RuntimeException('TURN credential cache is unavailable');
    }
    $cacheFile = $dir . '/' . hash('sha256', $secret['keyId'] . ':' . $identity) . '.json';
    $handle = fopen($cacheFile, 'c+');
    if (!$handle) {
        throw new RuntimeException('TURN credential cache is unavailable');
    }
    chmod($cacheFile, 0600);
    try {
        if (!flock($handle, LOCK_EX)) {
            throw new RuntimeException('TURN credential cache is busy');
        }
        $cached = json_decode(stream_get_contents($handle), true);
        $now = time();
        if (is_array($cached) && ($cached['refresh_at'] ?? 0) > $now) {
            return $cached;
        }
        $curl = curl_init('https://rtc.live.cloudflare.com/v1/turn/keys/' . $secret['keyId'] . '/credentials/generate-ice-servers');
        curl_setopt_array($curl, [
            CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode(['ttl' => 86400]),
            CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $secret['apiToken'], 'Content-Type: application/json'],
            CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 3, CURLOPT_TIMEOUT => 8,
        ]);
        $response = curl_exec($curl);
        $status = (int)curl_getinfo($curl, CURLINFO_HTTP_CODE);
        curl_close($curl);
        $data = is_string($response) ? json_decode($response, true) : null;
        $servers = $data['iceServers'] ?? null;
        $valid = is_array($servers) && count($servers) > 0;
        $hasTurn = false;
        foreach ($valid ? $servers : [] as $server) {
            foreach ((array)($server['urls'] ?? []) as $url) {
                if (!is_string($url) || !preg_match('#^stuns?:|^turns?:#', $url)) {
                    $valid = false;
                }
                if (is_string($url) && preg_match('#^turns?:#', $url)) {
                    $hasTurn = true;
                    if (empty($server['username']) || empty($server['credential'])) {
                        $valid = false;
                    }
                }
            }
        }
        if ($status !== 201 && $status !== 200 || !$valid || !$hasTurn) {
            // Still-valid credentials allow calls to continue during a temporary provider outage.
            if (is_array($cached) && ($cached['expires_at'] ?? 0) > $now + 300) {
                error_log('[smartmeet] TURN refresh failed; using unexpired cached credentials (HTTP ' . $status . ')');
                return $cached;
            }
            throw new RuntimeException('TURN credentials unavailable (HTTP ' . $status . ')');
        }
        $result = ['ice_servers' => $servers, 'expires_at' => $now + 86400, 'refresh_at' => $now + 43200];
        rewind($handle);
        ftruncate($handle, 0);
        fwrite($handle, json_encode($result, JSON_THROW_ON_ERROR));
        fflush($handle);
        return $result;
    } finally {
        flock($handle, LOCK_UN);
        fclose($handle);
    }
}
