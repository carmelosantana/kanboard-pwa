<?php

namespace Kanboard\Plugin\Pwa\Controller;

use Kanboard\Controller\BaseController;
use Kanboard\Plugin\Pwa\Plugin;

class PwaController extends BaseController
{
    public function worker(): void
    {
        $script = file_get_contents(__DIR__.'/../Assets/sw.js');
        $script = str_replace(
            ['__PWA_VERSION__', '__PWA_BASE__'],
            [json_encode(Plugin::VERSION), json_encode((string) $this->helper->url->dir(), JSON_UNESCAPED_SLASHES)],
            $script
        );

        $this->response
            ->withContentType('text/javascript; charset=utf-8')
            ->withHeader('Cache-Control', 'no-cache')
            ->withBody($script)
            ->send();
    }

    public function manifest(): void
    {
        $manifest = $this->container['pwaManifestBuilder']->build((string) $this->helper->url->dir());

        $this->response
            ->withContentType('application/manifest+json')
            ->withHeader('Cache-Control', 'no-cache')
            ->withHeader('X-Content-Type-Options', 'nosniff')
            ->withBody(json_encode($manifest, JSON_UNESCAPED_SLASHES))
            ->send();
    }

    public function offline(): void
    {
        $this->response->withHeader('Cache-Control', 'no-cache')->html(
            $this->template->render('Pwa:offline', [
                'appName' => $this->configModel->get('pwa_app_name', 'Kanboard'),
                'basePath' => rtrim((string) $this->helper->url->dir(), '/').'/',
                'colors' => $this->container['pwaThemeColors']->colors(),
            ])
        );
    }
}
