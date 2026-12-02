<?php

use Kanboard\Core\ObjectStorage\FileStorage;
use Kanboard\Core\ObjectStorage\ObjectStorageException;
use Kanboard\Plugin\Pwa\Plugin;
use KanboardTests\units\Base;

class IconStoreTest extends Base
{
    private string $directory;

    protected function setUp(): void
    {
        parent::setUp();
        $this->directory = sys_get_temp_dir().'/pwa-icons-'.bin2hex(random_bytes(8));
        mkdir($this->directory);
        $this->container['objectStorage'] = new FileStorage($this->directory);
        $this->container['harborTheme'] = new class {
            public function colors(): array
            {
                return ['light' => '#f8f5f2', 'dark' => '#080f17'];
            }
        };
        (new Plugin($this->container))->initialize();
    }

    protected function tearDown(): void
    {
        foreach (glob($this->directory.'/pwa/*.png') as $file) {
            unlink($file);
        }
        if (is_dir($this->directory.'/pwa')) {
            rmdir($this->directory.'/pwa');
        }
        unlink($this->directory.'/upload');
        rmdir($this->directory);
        parent::tearDown();
    }

    public static function imageTypes(): iterable
    {
        yield 'PNG' => ['imagepng'];
        yield 'JPEG' => ['imagejpeg'];
    }

    /** @dataProvider imageTypes */
    public function testReencodesAllSizesAndRemovesThem(string $encode): void
    {
        $original = imagecreatetruecolor(600, 600);
        imagefill($original, 0, 0, 0xff0000);
        $path = $this->directory.'/upload';
        $this->assertTrue($encode($original, $path));
        $marker = '<?php /* upload trailer */ ?>';
        if ($encode === 'imagepng') {
            file_put_contents($path, $marker, FILE_APPEND);
        }

        $store = new \Kanboard\Plugin\Pwa\Service\IconStore($this->container);
        $store->save($path);
        $sizes = [
            'apple-touch-icon-180' => 180,
            'icon-192' => 192,
            'icon-512' => 512,
            'maskable-192' => 192,
            'maskable-512' => 512,
        ];
        $this->assertCount(5, glob($this->directory.'/pwa/*'));
        foreach ($sizes as $name => $size) {
            $file = $this->directory.'/pwa/'.$name.'.png';
            $info = getimagesize($file);
            $this->assertSame([$size, $size, IMAGETYPE_PNG], array_slice($info, 0, 3));
            $this->assertStringNotContainsString($marker, file_get_contents($file));
            if (str_starts_with($name, 'maskable-')) {
                $image = imagecreatefrompng($file);
                $inset = intdiv($size - (int) round($size * 0.8), 2);
                $this->assertSame(0x080f17, imagecolorat($image, 0, 0));
                $this->assertSame(0x080f17, imagecolorat($image, $inset - 1, $inset));
                $this->assertNotSame(0x080f17, imagecolorat($image, $inset, $inset));
                $this->assertSame(0x080f17, imagecolorat($image, $size - 1, $size - 1));
            }
        }

        $hash = hash_file('sha256', $this->directory.'/pwa/icon-512.png');
        $version = $this->container['configModel']->get('pwa_icon_version');
        $this->assertMatchesRegularExpression('/^[0-9a-f]{8,32}$/', $version);
        $this->assertStringStartsWith($version, $hash);

        $store->remove();
        $this->assertSame([], glob($this->directory.'/pwa/*'));
        $this->assertSame('', $this->container['configModel']->get('pwa_icon_version'));
    }

    public static function jpegOrientations(): iterable
    {
        $little = static fn (int $orientation): string =>
            'II'.pack('vVvvvVvvV', 42, 8, 1, 0x0112, 3, 1, $orientation, 0, 0);
        $big = static fn (int $orientation): string =>
            'MM'.pack('nNnnnNnnN', 42, 8, 1, 0x0112, 3, 1, $orientation, 0, 0);

        yield 'no EXIF' => [null, [128, 256], [256, 48]];
        yield 'invalid IFD offset' => ['II'.pack('vV', 42, 0xffffffff), [128, 256], [256, 48]];
        yield 'horizontal flip' => [$little(2), [384, 256], [256, 48]];
        yield '180 degrees' => [$little(3), [384, 256], [256, 464]];
        yield 'vertical flip' => [$little(4), [128, 256], [256, 464]];
        yield 'transpose' => [$little(5), [256, 128], [48, 256]];
        yield 'clockwise, little endian' => [$little(6), [256, 128], [464, 256]];
        yield 'clockwise, big endian' => [$big(6), [256, 128], [464, 256]];
        yield 'transverse' => [$little(7), [256, 384], [464, 256]];
        yield 'counterclockwise' => [$little(8), [256, 384], [48, 256]];
    }

    /** @dataProvider jpegOrientations */
    public function testAppliesJpegOrientation(?string $tiff, array $redPoint, array $bluePoint): void
    {
        $original = imagecreatetruecolor(600, 600);
        imagefilledrectangle($original, 0, 100, 299, 499, 0xff0000);
        imagefilledrectangle($original, 0, 0, 599, 99, 0x0000ff);
        $path = $this->directory.'/upload';
        $this->assertTrue(imagejpeg($original, $path));
        if ($tiff !== null) {
            $jpeg = file_get_contents($path);
            $exif = "Exif\0\0".$tiff;
            $app1 = "\xff\xe1".pack('n', strlen($exif) + 2).$exif;
            file_put_contents($path, substr_replace($jpeg, $app1, 2, 0));
        }

        $this->container['pwaIconStore']->save($path);

        $icon = imagecreatefrompng($this->directory.'/pwa/icon-512.png');
        $red = imagecolorsforindex($icon, imagecolorat($icon, ...$redPoint));
        $blue = imagecolorsforindex($icon, imagecolorat($icon, ...$bluePoint));
        // JPEG compression can shift the channel values slightly.
        $this->assertGreaterThan(240, $red['red']);
        $this->assertGreaterThan(240, $blue['blue']);
    }

    public function testRotatesLargeJpegsWithoutASecondFullSizeBitmap(): void
    {
        // Codex review 2026-12-02: imagerotate() on the decoded upload doubled peak memory (a 4096 px JPEG within the
        // upload limits needs 64 MiB decoded). Scaling to icon size first keeps one full-size bitmap at most.
        $original = imagecreatetruecolor(4096, 4096);
        imagefilledrectangle($original, 0, 0, 2047, 4095, 0xff0000);
        $path = $this->directory.'/upload';
        $this->assertTrue(imagejpeg($original, $path, 50));
        unset($original);
        $exif = "Exif\0\0".'II'.pack('vVvvvVvvV', 42, 8, 1, 0x0112, 3, 1, 6, 0, 0);
        $jpeg = file_get_contents($path);
        file_put_contents($path, substr_replace($jpeg, "\xff\xe1".pack('n', strlen($exif) + 2).$exif, 2, 0));

        // GD allocates outside PHP's memory manager, so measure the process: reset its peak RSS, then read VmHWM.
        if (!is_writable('/proc/self/clear_refs')) {
            $this->markTestSkipped('Needs Linux /proc to measure peak RSS.');
        }
        $kib = static fn (string $field): int =>
            preg_match('/^'.$field.':\s+(\d+) kB/m', file_get_contents('/proc/self/status'), $m) ? (int) $m[1] : 0;
        file_put_contents('/proc/self/clear_refs', '5');
        $before = $kib('VmRSS');
        $this->container['pwaIconStore']->save($path);
        $peak = ($kib('VmHWM') - $before) * 1024;

        $fullBitmap = 4096 * 4096 * 4;
        $this->assertGreaterThan($fullBitmap / 2, $peak, 'the decode is measured, so this test can fail');
        $this->assertLessThan((int) ($fullBitmap * 1.5), $peak);
        $icon = imagecreatefrompng($this->directory.'/pwa/icon-512.png');
        $this->assertGreaterThan(240, imagecolorsforindex($icon, imagecolorat($icon, 256, 128))['red']);
    }

    public function testClearsIconVersionWhenAReplacementWriteThrows(): void
    {
        $this->assertTrue($this->container['configModel']->save(['pwa_icon_version' => '123456abcdef']));
        $this->container['objectStorage'] = new class($this->directory) extends FileStorage {
            public function put($key, &$blob)
            {
                if ($key === 'pwa/icon-512.png') {
                    throw new ObjectStorageException('Test icon write failure');
                }

                return parent::put($key, $blob);
            }
        };
        $path = $this->directory.'/upload';
        $this->assertTrue(imagepng(imagecreatetruecolor(16, 16), $path));

        $this->expectException(ObjectStorageException::class);
        $this->expectExceptionMessage('Test icon write failure');
        try {
            $this->container['pwaIconStore']->save($path);
        } finally {
            $this->assertSame('', $this->container['configModel']->getOption('pwa_icon_version'));
        }
    }

    public function testFlattensTheAppleTouchIconAtFullSizeAndPreservesStandardIconAlpha(): void
    {
        $original = imagecreatetruecolor(600, 600);
        imagealphablending($original, false);
        imagesavealpha($original, true);
        imagefill($original, 0, 0, 0xff0000);
        $transparent = imagecolorallocatealpha($original, 0, 0, 0, 127);
        imagefilledrectangle($original, 0, 0, 59, 59, $transparent);
        $path = $this->directory.'/upload';
        $this->assertTrue(imagepng($original, $path));

        $this->container['pwaIconStore']->save($path);

        $touchIcon = imagecreatefrompng($this->directory.'/pwa/apple-touch-icon-180.png');
        $this->assertSame(0x080f17, imagecolorat($touchIcon, 0, 0));
        $this->assertSame(0xff0000, imagecolorat($touchIcon, 0, 90));

        $standardIcon = imagecreatefrompng($this->directory.'/pwa/icon-192.png');
        $corner = imagecolorsforindex($standardIcon, imagecolorat($standardIcon, 0, 0));
        $this->assertSame(127, $corner['alpha']);
    }
}
