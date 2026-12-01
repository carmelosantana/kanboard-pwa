<?php

use Kanboard\Plugin\Pwa\Plugin;
use KanboardTests\units\Base;

class InstallTest extends Base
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

    public function testUserDropdownContainsOneHiddenInstallLink(): void
    {
        $menu = $this->renderHook('template:header:dropdown');
        $item = '//li[@data-pwa-install]';

        $this->assertCount(1, $menu->query($item));
        $this->assertCount(1, $menu->query($item.'[@hidden]/a[@href]'));
        $this->assertSame('Install app', $menu->evaluate('normalize-space('.$item.'/a)'));
        $this->assertCount(1, $menu->query($item.'//i[contains(concat(" ", normalize-space(@class), " "), " fa-download ")]'));
    }

    public function testLayoutContainsIphoneInstructionsInOrder(): void
    {
        $layout = $this->renderHook('template:layout:bottom');
        $dialog = '//dialog[@id="pwa-ios-howto"]';

        $this->assertCount(1, $layout->query($dialog));
        $this->assertSame('Install on iPhone', $layout->evaluate('normalize-space('.$dialog.'/h2)'));
        $steps = [];
        foreach ($layout->query($dialog.'/ol/li') as $step) {
            $steps[] = trim($step->textContent);
        }
        $this->assertSame([
            'Tap the Share button.',
            'Choose Add to Home Screen.',
            'Tap Add.',
        ], $steps);
    }

    public function testLayoutLoadsStylesScopedToIphoneDialog(): void
    {
        $this->assertContains(
            ['template' => 'plugins/Pwa/Assets/install.css'],
            $this->container['hook']->getListeners('template:layout:css')
        );

        $path = __DIR__.'/../Assets/install.css';
        $this->assertFileExists($path);
        $css = file_get_contents($path);
        $this->assertMatchesRegularExpression(
            '/(?:^|})\s*#pwa-ios-howto\s*\{[^}]*\bbackground:\s*var\(--popover\s*[,)]/',
            $css
        );
        preg_match_all('/([^{}]+)\{[^{}]*\}/', $css, $rules);
        foreach ($rules[1] as $selectors) {
            foreach (explode(',', $selectors) as $selector) {
                $this->assertMatchesRegularExpression('/^#pwa-ios-howto(?:$|::backdrop$|\s+[a-z])/', trim($selector));
            }
        }
    }

    private function renderHook(string $hook): DOMXPath
    {
        $html = $this->container['template']->hook->render($hook);
        $document = new DOMDocument();
        $document->loadHTML('<!doctype html><html><body>'.$html.'</body></html>', LIBXML_NOERROR);

        return new DOMXPath($document);
    }
}
