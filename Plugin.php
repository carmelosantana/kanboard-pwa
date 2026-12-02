<?php

namespace Kanboard\Plugin\Pwa;

use Kanboard\Core\Plugin\Base;
use Kanboard\Core\Security\Role;
use Kanboard\Plugin\Pwa\Service\IconStore;
use Kanboard\Plugin\Pwa\Service\ManifestBuilder;
use Kanboard\Plugin\Pwa\Service\ThemeColors;

class Plugin extends Base
{
    public const VERSION = '1.0.1';

    public function initialize(): void
    {
        $this->container['pwaThemeColors'] = static function ($container) {
            return new ThemeColors($container);
        };
        $this->container['pwaIconStore'] = static function ($container) {
            return new IconStore($container);
        };
        $this->container['pwaManifestBuilder'] = static function ($container) {
            return new ManifestBuilder($container);
        };

        $this->applicationAccessMap->add('PwaController', 'manifest', Role::APP_PUBLIC);
        $this->applicationAccessMap->add('PwaController', 'worker', Role::APP_PUBLIC);
        $this->applicationAccessMap->add('PwaController', 'offline', Role::APP_PUBLIC);
        $this->applicationAccessMap->add('PwaController', 'icon', Role::APP_PUBLIC);
        $this->applicationAccessMap->add('PwaSettingsController', ['show', 'save', 'uploadIcon', 'removeIcon'], Role::APP_ADMIN);

        $this->hook->on('template:config:sidebar', ['template' => 'Pwa:config/sidebar']);
        $this->hook->on('kit:modules', static fn (string $controller, ?string $plugin): array =>
            $controller === 'PwaSettingsController' && $plugin === 'Pwa' ? ['settings'] : []
        );

        $this->template->hook->attach('template:layout:head', 'Pwa:head', [
            'getPwaHeadData' => function (): array {
                return [
                    'colors' => $this->container['pwaThemeColors']->colors(),
                    'workerUrl' => $this->helper->url->to('PwaController', 'worker', ['plugin' => 'Pwa']),
                    'touchIconUrl' => $this->container['pwaIconStore']->url($this->helper->url->dir(), 'apple-touch-icon-180'),
                ];
            },
        ]);
        $this->template->hook->attach('template:header:dropdown', 'Pwa:install/menu_item');
        $this->template->hook->attach('template:layout:bottom', 'Pwa:install/ios_howto');
        $this->hook->on('template:layout:css', ['template' => 'plugins/Pwa/Assets/install.css']);
        $this->hook->on('template:layout:js', ['template' => 'plugins/Pwa/Assets/register.js']);
    }

    public function getPluginName(): string
    {
        return 'Pwa';
    }

    public function getPluginDescription(): string
    {
        return 'Installable phone app shell for Kanboard, on Harbor.';
    }

    public function getPluginVersion(): string
    {
        return self::VERSION;
    }

    public function getPluginAuthor(): string
    {
        return 'Carmelo Santana';
    }

    public function getPluginHomepage(): string
    {
        return 'https://github.com/carmelosantana/kanboard-pwa';
    }

    public function getPluginLicense(): string
    {
        return 'MIT';
    }

    public function getCompatibleVersion(): string
    {
        return '>=1.2.47';
    }
}
