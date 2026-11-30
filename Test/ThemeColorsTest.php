<?php

use Kanboard\Plugin\Pwa\Plugin;
use Kanboard\Plugin\Pwa\Service\ThemeColors;
use KanboardTests\units\Base;

class ThemeColorsTest extends Base
{
    protected function setUp(): void
    {
        parent::setUp();
        $this->container['harborTheme'] = new class {
            public array $palette = ['light' => '#f8f5f2', 'dark' => '#080f17'];

            public function colors(): array
            {
                return $this->palette;
            }
        };
    }

    public function testReturnsHarborColors(): void
    {
        $colors = new ThemeColors($this->container);
        $expected = ['light' => '#f8f5f2', 'dark' => '#080f17'];
        $this->assertSame($expected, $colors->colors());

        (new Plugin($this->container))->initialize();
        $this->assertInstanceOf(ThemeColors::class, $this->container['pwaThemeColors']);
        $this->assertSame($expected, $this->container['pwaThemeColors']->colors());
    }

    public function testFollowsHarborPaletteChanges(): void
    {
        $colors = new ThemeColors($this->container);
        $this->assertSame(['light' => '#f8f5f2', 'dark' => '#080f17'], $colors->colors());

        $this->container['harborTheme']->palette = ['light' => '#E4F1FA', 'dark' => '#102938'];
        $this->assertSame(['light' => '#E4F1FA', 'dark' => '#102938'], $colors->colors());
    }

    public function testRejectsEitherInvalidColorAndReplacesThePair(): void
    {
        $colors = new ThemeColors($this->container);
        $safe = ['light' => '#ffffff', 'dark' => '#000000'];

        $this->container['harborTheme']->palette = ['light' => 'oklch(1 0 0)', 'dark' => '#080f17'];
        $this->assertSame($safe, $colors->colors());

        $this->container['harborTheme']->palette = ['light' => '#f8f5f2', 'dark' => 'red;}'];
        $this->assertSame($safe, $colors->colors());
    }
}
