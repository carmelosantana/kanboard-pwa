<?php

use Kanboard\Core\ObjectStorage\FileStorage;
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
