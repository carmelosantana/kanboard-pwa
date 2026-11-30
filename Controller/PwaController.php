<?php

namespace Kanboard\Plugin\Pwa\Controller;

use Kanboard\Controller\BaseController;

class PwaController extends BaseController
{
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
}
