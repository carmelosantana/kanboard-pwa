<?php

use Kanboard\Core\Controller\Runner;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Core\Session\SessionManager;
use Kanboard\Plugin\Pwa\Plugin;
use Kanboard\Plugin\Pwa\Service\ManifestBuilder;
use KanboardTests\units\Base;

class ManifestTest extends Base
{
    protected function setUp(): void
    {
        parent::setUp();
        $this->container['harborTheme'] = new class {
            public function colors(): array
            {
                return ['light' => '#f8f5f2', 'dark' => '#080f17'];
            }
        };
        (new Plugin($this->container))->initialize();
    }

    public function testBuildsManifestForSubdirectoryInstall(): void
    {
        $this->assertTrue($this->container['configModel']->save(['pwa_app_name' => 'Team Board']));
        $manifest = (new ManifestBuilder($this->container))->build('/kanboard/');

        $this->assertSame('/kanboard/', $manifest['id']);
        $this->assertSame('/kanboard/', $manifest['scope']);
        $this->assertSame('/kanboard/?controller=DashboardController&action=show', $manifest['start_url']);
        $this->assertSame('standalone', $manifest['display']);
        $this->assertSame('Team Board', $manifest['name']);
        $this->assertSame('Team Board', $manifest['short_name']);
        $this->assertSame('#080f17', $manifest['theme_color']);
        $this->assertSame('#080f17', $manifest['background_color']);
        $this->assertArrayNotHasKey('shortcuts', $manifest);

        $this->assertCount(4, $manifest['icons']);
        $icons = array_column($manifest['icons'], null, 'src');
        $iconBase = '/kanboard/plugins/Pwa/Assets/icons/';
        foreach (['icon' => 'any', 'maskable' => 'maskable'] as $filename => $purpose) {
            foreach ([192, 512] as $size) {
                $src = $iconBase.$filename.'-'.$size.'.png';
                $this->assertArrayHasKey($src, $icons);
                $this->assertSame($size.'x'.$size, $icons[$src]['sizes']);
                $this->assertSame('image/png', $icons[$src]['type']);
                $this->assertSame($purpose, $icons[$src]['purpose']);
            }
        }
    }

    public function testUsesRootScopeAndDefaultName(): void
    {
        $manifest = (new ManifestBuilder($this->container))->build('/');

        $this->assertSame('/', $manifest['scope']);
        $this->assertSame('Kanboard', $manifest['name']);
        $this->assertSame('Kanboard', $manifest['short_name']);
    }

    public function testUsesVersionedCustomIconUrls(): void
    {
        $this->assertTrue($this->container['configModel']->save(['pwa_icon_version' => '123456abcdef']));
        $manifest = $this->container['pwaManifestBuilder']->build('/kanboard/');
        $url = '/kanboard/?controller=PwaController&action=icon&plugin=Pwa&name=';

        $this->assertSame([
            $url.'icon-192&v=123456abcdef',
            $url.'icon-512&v=123456abcdef',
            $url.'maskable-192&v=123456abcdef',
            $url.'maskable-512&v=123456abcdef',
        ], array_column($manifest['icons'], 'src'));
    }

    public function testServesManifestToAnonymousRequest(): void
    {
        $response = $this->requestManifest();

        $this->assertSame(200, (new ReflectionProperty(Response::class, 'httpStatusCode'))->getValue($response));
        $headers = (new ReflectionProperty(Response::class, 'httpHeaders'))->getValue($response);
        $this->assertSame('application/manifest+json', $headers['Content-Type']);
        $this->assertSame('no-cache', $headers['Cache-Control']);
        $this->assertSame('nosniff', $headers['X-Content-Type-Options']);
        $manifest = (new ManifestBuilder($this->container))->build('/kanboard/');
        $this->assertSame(
            json_encode($manifest, JSON_UNESCAPED_SLASHES),
            (new ReflectionProperty(Response::class, 'httpBody'))->getValue($response)
        );
    }

    public function testRejectsAnInvalidUtf8AppName(): void
    {
        $this->assertTrue($this->container['configModel']->save(['pwa_app_name' => "\xB1\x31"]));
        $response = $this->requestManifest();

        $this->assertSame(500, (new ReflectionProperty(Response::class, 'httpStatusCode'))->getValue($response));
        $headers = (new ReflectionProperty(Response::class, 'httpHeaders'))->getValue($response);
        $this->assertSame('no-store', $headers['Cache-Control']);
        $this->assertSame('', (new ReflectionProperty(Response::class, 'httpBody'))->getValue($response));
    }

    private function requestManifest(): Response
    {
        $query = ['controller' => 'PwaController', 'action' => 'manifest', 'plugin' => 'Pwa'];
        $this->container['request'] = new Request($this->container, [
            'PHP_SELF' => '/kanboard/index.php',
            'REQUEST_METHOD' => 'GET',
            'REQUEST_URI' => '/kanboard/?'.http_build_query($query),
        ], $query);
        $this->container['sessionManager'] = $this->createStub(SessionManager::class);
        $this->container['cspRules'] = [];

        $response = $this->getMockBuilder(Response::class)
            ->setConstructorArgs([$this->container])
            ->onlyMethods(['send', 'redirect'])
            ->getMock();
        $response->expects($this->once())->method('send');
        $response->expects($this->never())->method('redirect');
        $this->container['response'] = $response;

        $this->container['router']->dispatch();
        (new Runner($this->container))->execute();

        return $response;
    }
}
