<?php

namespace Kanboard\Plugin\Pwa;

use Kanboard\Core\Plugin\Base;

class Plugin extends Base
{
    public const VERSION = '0.1.0';

    public function initialize(): void
    {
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
