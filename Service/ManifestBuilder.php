<?php

namespace Kanboard\Plugin\Pwa\Service;

use Pimple\Container;

final class ManifestBuilder
{
    public function __construct(private readonly Container $container)
    {
    }

    public function build(string $base): array
    {
        $base = rtrim($base, '/').'/';
        $name = $this->container['configModel']->get('pwa_app_name', 'Kanboard');
        $dark = $this->container['pwaThemeColors']->colors()['dark'];
        $iconStore = $this->container['pwaIconStore'];
        $icons = [];

        foreach (['icon' => 'any', 'maskable' => 'maskable'] as $filename => $purpose) {
            foreach ([192, 512] as $size) {
                $icons[] = [
                    'src' => $iconStore->url($base, $filename.'-'.$size),
                    'sizes' => $size.'x'.$size,
                    'type' => 'image/png',
                    'purpose' => $purpose,
                ];
            }
        }

        return [
            'id' => $base,
            'scope' => $base,
            'start_url' => $base.'?controller=DashboardController&action=show',
            'display' => 'standalone',
            'name' => $name,
            'short_name' => $name,
            'theme_color' => $dark,
            'background_color' => $dark,
            'icons' => $icons,
        ];
    }
}
