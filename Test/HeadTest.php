<?php

use Kanboard\Core\Http\Request;
use Kanboard\Plugin\Pwa\Plugin;
use KanboardTests\units\Base;

class HeadTest extends Base
{
    public function testRendersAppShellHeadForSubdirectoryInstall(): void
    {
        $this->container['request'] = new Request($this->container, [
            'PHP_SELF' => '/kanboard/index.php',
            'REQUEST_METHOD' => 'GET',
            'HTTP_HOST' => 'kb.test:8443',
            'HTTP_X_FORWARDED_PROTO' => 'https',
        ], []);
        $appName = 'Team "Design" & Delivery';
        $this->assertTrue($this->container['configModel']->save(['pwa_app_name' => $appName]));
        [, $head] = $this->renderHead();

        $manifest = $head->query('//link[@rel="manifest"]');
        $this->assertCount(1, $manifest);
        $this->assertSame('/kanboard/?controller=PwaController&action=manifest&plugin=Pwa', $manifest->item(0)->getAttribute('href'));

        $this->assertCount(2, $head->query('//meta[@name="theme-color"]'));
        $this->assertSame('#f8f5f2', $head->evaluate('string(//meta[@name="theme-color" and @media="(prefers-color-scheme: light)"]/@content)'));
        $this->assertSame('#080f17', $head->evaluate('string(//meta[@name="theme-color" and @media="(prefers-color-scheme: dark)"]/@content)'));
        $this->assertSame($appName, $head->evaluate('string(//meta[@name="apple-mobile-web-app-title"]/@content)'));
        $this->assertSame('default', $head->evaluate('string(//meta[@name="apple-mobile-web-app-status-bar-style"]/@content)'));
        $this->assertSame(
            '/kanboard/plugins/Pwa/Assets/icons/apple-touch-icon-180.png',
            $head->evaluate('string(//link[@rel="apple-touch-icon" and @sizes="180x180" and @data-pwa]/@href)')
        );

        $this->assertSame(
            '/kanboard/?controller=PwaController&action=worker&plugin=Pwa',
            $head->evaluate('string(//meta[@name="pwa-worker"]/@content)')
        );
        $this->assertSame('/kanboard/', $head->evaluate('string(//meta[@name="pwa-scope"]/@content)'));

        $viewport = '//meta[@name="viewport"]';
        $this->assertCount(1, $head->query($viewport));
        $this->assertSame('width=device-width, initial-scale=1, viewport-fit=cover', $head->evaluate('string('.$viewport.'/@content)'));
        $script = $head->query($viewport.'/following-sibling::script[@src="/kanboard/plugins/Pwa/Assets/viewport.js"]');
        $this->assertCount(1, $script);
        $this->assertFalse($script->item(0)->hasAttribute('defer'));
        $this->assertFalse($script->item(0)->hasAttribute('async'));

        $layoutJs = $this->container['template']->hook->asset('js', 'template:layout:js');
        $this->assertStringContainsString('/kanboard/plugins/Pwa/Assets/register.js?', $layoutJs);
    }

    public function testWorkerPathIgnoresRequestHost(): void
    {
        $this->container['request'] = new Request($this->container, [
            'PHP_SELF' => '/kanboard/index.php',
            'REQUEST_METHOD' => 'GET',
            'HTTP_HOST' => 'evil.test',
        ], []);
        [$html, $head] = $this->renderHead();

        $this->assertSame(
            '/kanboard/?controller=PwaController&action=worker&plugin=Pwa',
            $head->evaluate('string(//meta[@name="pwa-worker"]/@content)')
        );
        $this->assertStringNotContainsString('evil.test', $html);
    }

    public function testUsesVersionedCustomTouchIconUrl(): void
    {
        $this->container['request'] = new Request($this->container, [
            'PHP_SELF' => '/kanboard/index.php',
            'REQUEST_METHOD' => 'GET',
        ], []);
        $this->assertTrue($this->container['configModel']->save(['pwa_icon_version' => '123456abcdef']));
        [, $head] = $this->renderHead();

        $this->assertSame(
            '/kanboard/?controller=PwaController&action=icon&plugin=Pwa&name=apple-touch-icon-180&v=123456abcdef',
            $head->evaluate('string(//link[@rel="apple-touch-icon" and @sizes="180x180" and @data-pwa]/@href)')
        );
    }

    private function renderHead(): array
    {
        $this->container['harborTheme'] = new class {
            public function colors(): array
            {
                return ['light' => '#f8f5f2', 'dark' => '#080f17'];
            }
        };
        (new Plugin($this->container))->initialize();

        $html = $this->container['template']->hook->render('template:layout:head');
        $this->assertNotEmpty($html, 'The Pwa head template was not rendered.');
        $document = new DOMDocument();
        $document->loadHTML('<!doctype html><html><head>'.$html.'</head><body></body></html>');

        return [$html, new DOMXPath($document)];
    }
}
