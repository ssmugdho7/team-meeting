<?php
declare(strict_types=1);

// Profile photos. Stored as storage/avatars/<id>.jpg (storage/ is denied by .htaccess), always a re-encoded
// 256x256 JPEG. users.avatar_version
// is 0 when there is no photo and goes up on every upload, so URLs carry ?v=N and can be cached forever.

const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
const AVATAR_SIZE = 256;
const AVATAR_MAX_PIXELS = 24_000_000; // decoded-size cap (about 96 MB of RGBA) against decompression bombs

/** Effective upload limit in bytes: 5 MB, or less when PHP's upload_max_filesize / post_max_size is lower. */
function avatar_max_bytes(): int
{
    $max = AVATAR_MAX_BYTES;
    foreach (['upload_max_filesize', 'post_max_size'] as $k) {
        $v = trim((string)ini_get($k));
        if ($v === '' || $v === '0') {
            continue;
        }
        $n = (int)$v;
        $n *= match (strtolower(substr($v, -1))) { 'g' => 1 << 30, 'm' => 1 << 20, 'k' => 1 << 10, default => 1 };
        if ($n > 0) {
            $max = min($max, $n);
        }
    }
    return $max;
}

function avatar_too_large(): string
{
    $mb = avatar_max_bytes() / (1 << 20);
    return 'Photo is too large (max ' . rtrim(rtrim(number_format($mb, 1, '.', ''), '0'), '.') . ' MB).';
}

/** Absolute avatars directory inside this app's storage/. */
function avatar_dir(): string
{
    return APP_ROOT . '/storage/avatars';
}

function avatar_file(int $userId): string
{
    return avatar_dir() . '/' . $userId . '.jpg';
}

/** Public URL of a user's photo in the running app, or null when they have none. */
function avatar_url(int $userId, int $version): ?string
{
    return $version > 0 ? url('/avatar/' . $userId) . '?v=' . $version : null;
}

/** Validate, normalise and store an uploaded photo ($_FILES entry). Returns an error message, or '' on success. */
function avatar_save(int $userId, array $file): string
{
    $err = $file['error'] ?? UPLOAD_ERR_NO_FILE;
    if (is_array($err)) {
        return 'Upload one image.';
    }
    if ($err === UPLOAD_ERR_INI_SIZE || $err === UPLOAD_ERR_FORM_SIZE) {
        return avatar_too_large();
    }
    if ($err === UPLOAD_ERR_NO_FILE) {
        return 'Choose an image to upload.';
    }
    $tmp = (string)($file['tmp_name'] ?? '');
    if ($err !== UPLOAD_ERR_OK || $tmp === '' || !is_uploaded_file($tmp)) {
        return 'Upload failed. Please try again.';
    }
    $size = (int)filesize($tmp);
    if ($size <= 0) {
        return 'Choose an image to upload.';
    }
    if ($size > AVATAR_MAX_BYTES) {
        return avatar_too_large();
    }
    if (!function_exists('imagecreatetruecolor')) {
        error_log('[avatar] GD extension missing');
        return 'Photo uploads are not available on this server.';
    }

    $allowed = [IMAGETYPE_JPEG => 'image/jpeg', IMAGETYPE_PNG => 'image/png', IMAGETYPE_WEBP => 'image/webp', IMAGETYPE_GIF => 'image/gif'];
    $info = @getimagesize($tmp);
    $sniffed = function_exists('finfo_open') ? (string)(new finfo(FILEINFO_MIME_TYPE))->file($tmp) : '';
    if (!$info || !isset($allowed[$info[2]]) || ($sniffed !== '' && $sniffed !== $allowed[$info[2]])) {
        return 'Use a JPEG, PNG, WebP or GIF image.';
    }
    [$w, $h, $type] = $info;
    if ($w < 1 || $h < 1 || $w * $h > AVATAR_MAX_PIXELS) {
        return 'Image dimensions are too large.';
    }

    $oldLimit = ini_get('memory_limit');
    @ini_set('memory_limit', '256M');
    try {
        $src = match ($type) {
            IMAGETYPE_JPEG => @imagecreatefromjpeg($tmp),
            IMAGETYPE_PNG => @imagecreatefrompng($tmp),
            IMAGETYPE_WEBP => function_exists('imagecreatefromwebp') ? @imagecreatefromwebp($tmp) : false,
            IMAGETYPE_GIF => @imagecreatefromgif($tmp),
        };
        if (!$src) {
            return 'That image could not be read.';
        }

        // Apply camera orientation before cropping (JPEG only; needs ext-exif).
        if ($type === IMAGETYPE_JPEG && function_exists('exif_read_data')) {
            $exif = @exif_read_data($tmp);
            $o = is_array($exif) ? (int)($exif['Orientation'] ?? 1) : 1;
            if (in_array($o, [2, 4, 5, 7], true)) {
                imageflip($src, $o === 4 ? IMG_FLIP_VERTICAL : IMG_FLIP_HORIZONTAL);
            }
            $angle = match ($o) { 3, 4 => 180, 5, 6 => -90, 7, 8 => 90, default => 0 };
            if ($angle !== 0) {
                $rot = imagerotate($src, $angle, 0);
                if ($rot) {
                    imagedestroy($src);
                    $src = $rot;
                }
            }
        }

        $w = imagesx($src);
        $h = imagesy($src);
        $side = min($w, $h);
        $dst = imagecreatetruecolor(AVATAR_SIZE, AVATAR_SIZE);
        imagefill($dst, 0, 0, imagecolorallocate($dst, 255, 255, 255)); // transparent areas become white
        imagecopyresampled($dst, $src, 0, 0, intdiv($w - $side, 2), intdiv($h - $side, 2), AVATAR_SIZE, AVATAR_SIZE, $side, $side);
        imagedestroy($src);

        $dir = avatar_dir();
        if (!is_dir($dir)) {
            @mkdir($dir, 0775, true);
        }
        $part = $dir . '/.' . $userId . '.' . bin2hex(random_bytes(6)) . '.tmp';
        $ok = imagejpeg($dst, $part, 85);
        imagedestroy($dst);
        if (!$ok || !@rename($part, avatar_file($userId))) {
            @unlink($part);
            error_log('[avatar] cannot write ' . avatar_file($userId));
            return 'Could not save the photo. Please try again.';
        }
    } finally {
        if ($oldLimit !== false) {
            @ini_set('memory_limit', $oldLimit);
        }
    }

    q('UPDATE users SET avatar_version = avatar_version + 1 WHERE id = ?', [$userId]);
    return '';
}

/** Remove a user's photo (file + version reset). */
function avatar_delete(int $userId): void
{
    @unlink(avatar_file($userId));
    q('UPDATE users SET avatar_version = 0 WHERE id = ?', [$userId]);
}

/** Stream a stored photo (immutable: URLs are versioned) or 404. */
function avatar_serve(int $userId): never
{
    $file = avatar_file($userId);
    if ($userId <= 0 || !is_file($file)) {
        abort(404, 'Photo not found.');
    }
    header_remove('Pragma');
    header_remove('Expires');
    header('Content-Type: image/jpeg');
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: public, max-age=31536000, immutable');
    header('Content-Length: ' . filesize($file));
    header("Content-Security-Policy: default-src 'none'");
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') {
        readfile($file);
    }
    exit;
}
