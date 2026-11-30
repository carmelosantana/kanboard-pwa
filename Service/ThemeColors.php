<?php

namespace Kanboard\Plugin\Pwa\Service;

use Pimple\Container;

final class ThemeColors
{
    public function __construct(private readonly Container $container)
    {
    }

    public function colors(): array
    {
        $colors = $this->container['harborTheme']->colors();
        $light = $colors['light'] ?? null;
        $dark = $colors['dark'] ?? null;
        $hex = '~\A#[0-9a-f]{6}\z~i';

        if (!is_string($light) || !is_string($dark) || !preg_match($hex, $light) || !preg_match($hex, $dark)) {
            return ['light' => '#ffffff', 'dark' => '#000000'];
        }

        return ['light' => $light, 'dark' => $dark];
    }
}
