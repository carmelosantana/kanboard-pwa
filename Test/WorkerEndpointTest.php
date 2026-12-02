<?php

use Kanboard\Core\Controller\Runner;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Core\Session\SessionManager;
use Kanboard\Plugin\Pwa\Plugin;
use KanboardTests\units\Base;

class WorkerEndpointTest extends Base
{
    public function testServesWorkerToAnonymousRequest(): void
    {
        (new Plugin($this->container))->initialize();
        $query = ['controller' => 'PwaController', 'action' => 'worker', 'plugin' => 'Pwa'];
        $base = '/team.board/';
        $this->container['request'] = new Request($this->container, [
            'PHP_SELF' => $base.'index.php',
            'REQUEST_METHOD' => 'GET',
            'REQUEST_URI' => $base.'?'.http_build_query($query),
        ], $query);
        $this->container['sessionManager'] = $this->createStub(SessionManager::class);
        $this->container['cspRules'] = [];

        $response = $this->getMockBuilder(Response::class)
            ->setConstructorArgs([$this->container])
            ->onlyMethods(['send', 'redirect', 'withSecurityHeaders'])
            ->getMock();
        // Kanboard's middleware also adds nosniff. Verify that the worker sets it itself.
        $response->method('withSecurityHeaders')->willReturnSelf();
        $response->expects($this->once())->method('send');
        $response->expects($this->never())->method('redirect');
        $this->container['response'] = $response;

        $this->container['router']->dispatch();
        (new Runner($this->container))->execute();

        $this->assertSame(200, (new ReflectionProperty(Response::class, 'httpStatusCode'))->getValue($response));
        $headers = array_change_key_case((new ReflectionProperty(Response::class, 'httpHeaders'))->getValue($response));
        $this->assertSame('text/javascript; charset=utf-8', $headers['content-type']);
        $this->assertSame('no-cache', $headers['cache-control']);
        $this->assertSame('nosniff', $headers['x-content-type-options'] ?? null);
        $this->assertArrayNotHasKey('service-worker-allowed', $headers);

        $body = (new ReflectionProperty(Response::class, 'httpBody'))->getValue($response);
        $this->assertStringContainsString('const VERSION = "1.0.0";', $body);
        $this->assertStringContainsString('const BASE = '.json_encode($base, JSON_UNESCAPED_SLASHES).';', $body);
        $this->assertStringNotContainsString('__PWA_VERSION__', $body);
        $this->assertStringNotContainsString('__PWA_BASE__', $body);
    }
}
