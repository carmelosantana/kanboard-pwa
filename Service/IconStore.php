<?php

namespace Kanboard\Plugin\Pwa\Service;

use GdImage;
use InvalidArgumentException;
use Kanboard\Core\ObjectStorage\ObjectStorageException;
use Pimple\Container;
use RuntimeException;

final class IconStore
{
    private const VERSION_KEY = 'pwa_icon_version';
    private const SIZES = [
        'apple-touch-icon-180' => 180,
        'icon-192' => 192,
        'icon-512' => 512,
        'maskable-192' => 192,
        'maskable-512' => 512,
    ];

    public function __construct(private readonly Container $container)
    {
    }

    public function save(string $path): void
    {
        $info = @getimagesize($path);
        $source = match ($info[2] ?? null) {
            IMAGETYPE_PNG => @imagecreatefrompng($path),
            IMAGETYPE_JPEG => @imagecreatefromjpeg($path),
            default => false,
        };
        if ($source === false) {
            throw new InvalidArgumentException('Upload a PNG or JPEG image.');
        }
        // Scale to the largest icon before rotating, so a rotation never holds a second full-size bitmap.
        $source = $this->scaleDown($source, max(self::SIZES));
        if ($info[2] === IMAGETYPE_JPEG) {
            $prefix = @file_get_contents($path, false, null, 0, 65536);
            $source = $this->orientJpeg($source, $this->jpegOrientation($prefix ?: ''));
        }

        $dark = hexdec(substr($this->container['pwaThemeColors']->colors()['dark'], 1));
        $icons = [];
        foreach (self::SIZES as $name => $size) {
            $maskable = str_starts_with($name, 'maskable-');
            $imageSize = $maskable ? (int) round($size * 0.8) : $size;
            $background = $maskable || $name === 'apple-touch-icon-180' ? $dark : null;
            $icons[$name] = $this->renderPng($source, $size, $imageSize, $background);
        }

        $this->withWriteLock(function () use ($icons): void {
            // Readers fall back to bundled icons if writing the replacement is interrupted.
            if ($this->container['configModel']->getOption(self::VERSION_KEY) !== '') {
                $this->setVersion('');
            }
            foreach ($icons as $name => $png) {
                if ($this->container['objectStorage']->put($this->key($name), $png) === false) {
                    throw new ObjectStorageException('Unable to store the Pwa icon '.$name);
                }
            }
            $this->setVersion(substr(hash('sha256', $icons['icon-512']), 0, 12));
        });
    }

    public function remove(): void
    {
        $this->withWriteLock(function (): void {
            $this->setVersion('');
            foreach (array_keys(self::SIZES) as $name) {
                $key = $this->key($name);
                try {
                    $this->container['objectStorage']->get($key);
                } catch (ObjectStorageException) {
                    continue;
                }
                if ($this->container['objectStorage']->remove($key) === false) {
                    throw new ObjectStorageException('Unable to remove the Pwa icon '.$name);
                }
            }
        });
    }

    public function version(): string
    {
        return $this->container['configModel']->get(self::VERSION_KEY);
    }

    public function url(string $base, string $name): string
    {
        $base = rtrim($base, '/').'/';
        $version = $this->version();
        if ($version === '') {
            return $base.'plugins/Pwa/Assets/icons/'.$name.'.png';
        }

        return $base.'?'.http_build_query([
            'controller' => 'PwaController',
            'action' => 'icon',
            'plugin' => 'Pwa',
            'name' => $name,
            'v' => $version,
        ], '', '&', PHP_QUERY_RFC3986);
    }

    public function read(string $name, string $requestedVersion): ?string
    {
        if (!isset(self::SIZES[$name]) || $requestedVersion === '') {
            return null;
        }

        $config = $this->container['configModel'];
        $version = $config->getOption(self::VERSION_KEY);
        if ($requestedVersion !== $version) {
            return null;
        }

        try {
            $png = $this->container['objectStorage']->get($this->key($name));
        } catch (ObjectStorageException) {
            return null;
        }

        if (!is_string($png) || $png === '' || $config->getOption(self::VERSION_KEY) !== $version) {
            return null;
        }

        return $png;
    }

    private function setVersion(string $version): void
    {
        if (!$this->container['configModel']->save([self::VERSION_KEY => $version])) {
            throw new RuntimeException('Unable to save the Pwa icon version.');
        }
        $this->container['memoryCache']->flush();
    }

    private function withWriteLock(callable $write): void
    {
        $lock = @fopen(DATA_DIR.'/pwa-icons.lock', 'c');
        if ($lock === false) {
            throw new RuntimeException('Unable to open the Pwa icon lock.');
        }
        try {
            if (!flock($lock, LOCK_EX)) {
                throw new RuntimeException('Unable to lock the Pwa icon store.');
            }
            $write();
        } finally {
            fclose($lock);
        }
    }

    private function key(string $name): string
    {
        return 'pwa/'.$name.'.png';
    }

    private function jpegOrientation(string $bytes): int
    {
        if (!str_starts_with($bytes, "\xff\xd8")) {
            return 1;
        }

        $length = strlen($bytes);
        $offset = 2;
        while ($offset < $length && $bytes[$offset] === "\xff") {
            // A marker may be preceded by extra 0xff fill bytes.
            $offset += strspn($bytes, "\xff", $offset);
            if ($offset === $length) {
                break;
            }
            $marker = ord($bytes[$offset++]);
            if ($marker === 0xda || $marker === 0xd9 || $marker === 0 || $marker === 0xd8) {
                break;
            }
            if ($marker === 0x01 || ($marker >= 0xd0 && $marker <= 0xd7)) {
                continue;
            }
            if ($offset + 2 > $length) {
                break;
            }

            $segmentLength = unpack('n', $bytes, $offset)[1];
            if ($segmentLength < 2 || $offset + $segmentLength > $length) {
                break;
            }
            if ($marker === 0xe1 && $segmentLength >= 8 && substr($bytes, $offset + 2, 6) === "Exif\0\0") {
                return $this->tiffOrientation(substr($bytes, $offset + 8, $segmentLength - 8));
            }
            $offset += $segmentLength;
        }

        return 1;
    }

    private function tiffOrientation(string $tiff): int
    {
        $length = strlen($tiff);
        $byteOrder = substr($tiff, 0, 2);
        if ($length < 8 || ($byteOrder !== 'II' && $byteOrder !== 'MM')) {
            return 1;
        }

        [$short, $long] = $byteOrder === 'II' ? ['v', 'V'] : ['n', 'N'];
        $header = unpack("{$short}magic/{$long}ifdOffset", $tiff, 2);
        $offset = $header['ifdOffset'];
        if ($header['magic'] !== 42 || $offset < 8 || $offset > $length - 6) {
            return 1;
        }

        $entries = unpack($short, $tiff, $offset)[1];
        $offset += 2;
        // Each IFD entry is 12 bytes and the directory ends with a 4-byte pointer.
        if ($entries > intdiv($length - $offset - 4, 12)) {
            return 1;
        }

        for ($i = 0; $i < $entries; ++$i, $offset += 12) {
            $entry = unpack("{$short}tag/{$short}type/{$long}count/{$short}value", $tiff, $offset);
            if ($entry['tag'] !== 0x0112) {
                continue;
            }

            $value = $entry['value'];
            return $entry['type'] === 3 && $entry['count'] === 1 && $value >= 1 && $value <= 8 ? $value : 1;
        }

        return 1;
    }

    private function scaleDown(GdImage $image, int $limit): GdImage
    {
        $width = imagesx($image);
        $height = imagesy($image);
        if (max($width, $height) <= $limit) {
            return $image;
        }

        $scale = $limit / max($width, $height);
        $scaled = imagecreatetruecolor(max(1, (int) round($width * $scale)), max(1, (int) round($height * $scale)));
        imagealphablending($scaled, false);
        imagesavealpha($scaled, true);
        imagecopyresampled($scaled, $image, 0, 0, 0, 0, imagesx($scaled), imagesy($scaled), $width, $height);

        return $scaled;
    }

    private function orientJpeg(GdImage $image, int $orientation): GdImage
    {
        if (in_array($orientation, [2, 5, 7], true)) {
            imageflip($image, IMG_FLIP_HORIZONTAL);
        } elseif ($orientation === 4) {
            imageflip($image, IMG_FLIP_VERTICAL);
        }

        $angle = match ($orientation) {
            3 => 180,
            5, 8 => 90,
            6, 7 => -90,
            default => 0,
        };
        if ($angle === 0) {
            return $image;
        }

        $rotated = imagerotate($image, $angle, 0);
        if ($rotated === false) {
            throw new RuntimeException('Unable to rotate the Pwa icon.');
        }

        return $rotated;
    }

    private function renderPng(GdImage $source, int $size, int $imageSize, ?int $background): string
    {
        $canvas = imagecreatetruecolor($size, $size);
        $inset = intdiv($size - $imageSize, 2);
        if ($background === null) {
            imagealphablending($canvas, false);
            imagesavealpha($canvas, true);
        } else {
            imagefill($canvas, 0, 0, $background);
        }
        imagecopyresampled($canvas, $source, $inset, $inset, 0, 0, $imageSize, $imageSize, imagesx($source), imagesy($source));

        ob_start();
        try {
            if (!imagepng($canvas)) {
                throw new RuntimeException('Unable to encode the Pwa icon.');
            }
            return ob_get_contents();
        } finally {
            ob_end_clean();
        }
    }
}
