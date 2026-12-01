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
