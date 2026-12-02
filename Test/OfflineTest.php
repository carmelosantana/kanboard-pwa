<?php

use Kanboard\Core\Controller\Runner;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Core\Session\SessionManager;
use Kanboard\Plugin\Pwa\Plugin;
use KanboardTests\units\Base;

class OfflineTest extends Base
{
    public function testServesStandaloneOfflinePageToAnonymousRequest(): void
    {
        $this->container['harborTheme'] = new class {
            public function colors(): array
            {
                return ['light' => '#f8f5f2', 'dark' => '#080f17'];
            }
        };
        (new Plugin($this->container))->initialize();
        $this->assertTrue($this->container['configModel']->save(['pwa_app_name' => 'Team & <Board>']));

        $base = '/team.board/';
        $query = ['controller' => 'PwaController', 'action' => 'offline', 'plugin' => 'Pwa'];
        $this->container['request'] = new Request($this->container, [
            'PHP_SELF' => $base.'index.php',
            'REQUEST_METHOD' => 'GET',
            'REQUEST_URI' => $base.'?'.http_build_query($query),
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

        $this->assertSame(200, (new ReflectionProperty(Response::class, 'httpStatusCode'))->getValue($response));
        $headers = (new ReflectionProperty(Response::class, 'httpHeaders'))->getValue($response);
        $this->assertSame('text/html; charset=utf-8', $headers['Content-Type']);
        $this->assertSame('no-cache', $headers['Cache-Control']);

        $body = (new ReflectionProperty(Response::class, 'httpBody'))->getValue($response);
        $this->assertStringStartsWith('<!doctype html>', strtolower($body));
        $this->assertStringEndsWith('</html>', trim($body));
        $this->assertStringNotContainsString('csrf_token', $body);
        $this->assertStringNotContainsString('onclick', $body);
        $this->assertStringContainsString('<title>Team &amp; &lt;Board&gt;</title>', $body);
        $this->assertStringContainsString('<h1>Team &amp; &lt;Board&gt;</h1>', $body);
        $this->assertStringContainsString("You're offline", $body);
        // Without the script, Retry goes home: the failed URL may be a signed-in GET action. offline.js swaps in
        // the requested page only when it is a known read-only route.
        $this->assertStringContainsString('<a href="'.$base.'">Retry</a>', $body);
        $this->assertStringContainsString('<meta name="pwa-offline-page" content="1">', $body);
        // The reconnect probe is the public manifest, never the signed-in page that failed.
        $this->assertStringContainsString(
            '<meta name="pwa-probe" content="'.$base.'?controller=PwaController&amp;action=manifest&amp;plugin=Pwa">',
            $body
        );
        $this->assertStringContainsString('<meta name="pwa-home" content="'.$base.'">', $body);
        // The CSP forbids inline script, so the reconnect logic is a precached file.
        // Versioned, like the worker's precache entry, so an upgrade never serves an older script.
        $this->assertStringContainsString(
            '<script src="'.$base.'plugins/Pwa/Assets/offline.js?v='.\Kanboard\Plugin\Pwa\Plugin::VERSION.'"></script>',
            $body
        );
        $this->assertSame(0, preg_match('~<script(?![^>]*\bsrc=)~', $body));

        $this->assertSame(1, preg_match('~<style>(.*?)</style>~s', $body, $style));
        $this->assertStringContainsString('color-scheme: light dark', $style[1]);
        $this->assertMatchesRegularExpression(
            '~background(?:-color)?:\s*light-dark\(\s*#f8f5f2\s*,\s*#080f17\s*\)~',
            $style[1]
        );
    }
}
