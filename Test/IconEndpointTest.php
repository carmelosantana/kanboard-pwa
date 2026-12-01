<?php

use Kanboard\Core\Controller\Runner;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Core\ObjectStorage\ObjectStorageInterface;
use Kanboard\Core\Session\SessionManager;
use Kanboard\Plugin\Pwa\Plugin;
use KanboardTests\units\Base;

class IconEndpointTest extends Base
{
    public function testServesOnlyTheStoredPngToAnAnonymousRequest(): void
    {
        $this->assertTrue($this->container['configModel']->save(['pwa_icon_version' => '123456abcdef']));
        $png = file_get_contents(__DIR__.'/../Assets/icons/icon-192.png');
        $storage = $this->createMock(ObjectStorageInterface::class);
        $storage->expects($this->once())->method('get')->with('pwa/icon-192.png')->willReturn($png);
        $this->container['objectStorage'] = $storage;

        [$status, $headers, $body] = $this->requestIcon(['name' => 'icon-192', 'v' => '123456abcdef']);

        $this->assertSame(200, $status);
        $this->assertSame('image/png', $headers['Content-Type']);
        $this->assertSame('nosniff', $headers['X-Content-Type-Options']);
        $this->assertSame('public, max-age=31536000, immutable', $headers['Cache-Control']);
        $this->assertSame($png, $body);
    }

    public static function unavailableIcons(): iterable
    {
        yield 'path' => [['name' => '../../config', 'v' => '123456abcdef'], '123456abcdef'];
        yield 'unknown size' => [['name' => 'icon-193', 'v' => '123456abcdef'], '123456abcdef'];
        yield 'unknown prefix' => [['name' => 'apple-touch-icon-192', 'v' => '123456abcdef'], '123456abcdef'];
        yield 'array parameter' => [['name' => ['icon-192'], 'v' => '123456abcdef'], '123456abcdef'];
        yield 'default icon' => [['name' => 'icon-192', 'v' => '123456abcdef'], ''];
        yield 'missing version' => [['name' => 'icon-192'], '123456abcdef'];
        yield 'empty version' => [['name' => 'icon-192', 'v' => ''], '123456abcdef'];
        yield 'stale version' => [['name' => 'icon-192', 'v' => 'old'], '123456abcdef'];
    }

    /** @dataProvider unavailableIcons */
    public function testUnavailableIconsReturn404(array $params, string $version): void
    {
        $this->assertTrue($this->container['configModel']->save(['pwa_icon_version' => $version]));
        $storage = $this->createMock(ObjectStorageInterface::class);
        $storage->expects($this->never())->method('get');
        $this->container['objectStorage'] = $storage;

        [$status, $headers, $body] = $this->requestIcon($params);

        $this->assertSame(404, $status);
        $this->assertSame('no-store', $headers['Cache-Control']);
        $this->assertSame('', $body);
    }

    private function requestIcon(array $params): array
    {
        (new Plugin($this->container))->initialize();
        $query = ['controller' => 'PwaController', 'plugin' => 'Pwa', 'action' => 'icon'] + $params;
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

        return [
            (new ReflectionProperty(Response::class, 'httpStatusCode'))->getValue($response),
            (new ReflectionProperty(Response::class, 'httpHeaders'))->getValue($response),
            (new ReflectionProperty(Response::class, 'httpBody'))->getValue($response),
        ];
    }
}
