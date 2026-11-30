<?php

use Kanboard\Plugin\Pwa\Plugin;
use KanboardTests\units\Base;

class PluginVersionTest extends Base
{
    public function testManifestVersionAndRequirements(): void
    {
        $plugin = new Plugin($this->container);
        $manifest = json_decode(file_get_contents(__DIR__.'/../plugin.json'), true, 512, JSON_THROW_ON_ERROR);

        $this->assertSame('0.1.0', $manifest['version']);
        $this->assertSame($manifest['version'], $plugin->getPluginVersion());
        $this->assertArrayHasKey('requires', $manifest);
        $this->assertIsArray($manifest['requires']);
        $this->assertCount(1, $manifest['requires']);
        $requirement = $manifest['requires'][0];
        $this->assertSame('Harbor', $requirement['plugin']);
        $this->assertSame('2.5.0', $requirement['min_version']);
        $this->assertIsString($requirement['reason']);
        $this->assertNotSame('', trim($requirement['reason']));
        $this->assertArrayNotHasKey('recommends', $manifest);

        $compatibility = $plugin->getCompatibleVersion();
        $this->assertMatchesRegularExpression('/^>=\d+\.\d+\.\d+$/D', $compatibility);
        $this->assertTrue(version_compare(substr($compatibility, 2), '1.2.47', '>='));
    }
}
