<?php

namespace Kanboard\Plugin\Pwa\Controller;

use InvalidArgumentException;
use Kanboard\Controller\BaseController;
use Kanboard\Core\ObjectStorage\ObjectStorageException;
use RuntimeException;

class PwaSettingsController extends BaseController
{
    private const MAX_ICON_BYTES = 2 * 1024 * 1024;

    public function show(): void
    {
        $icons = $this->container['pwaIconStore'];
        $this->response->html($this->helper->layout->config('Pwa:settings/show', [
            'title' => t('Settings').' &gt; Pwa',
            'values' => ['pwa_app_name' => $this->configModel->get('pwa_app_name', 'Kanboard')],
            'iconUrl' => $icons->url($this->helper->url->dir(), 'icon-192'),
            'hasCustomIcon' => $icons->version() !== '',
        ]));
    }

    public function save(): void
    {
        if (!$this->requirePostWithCsrf()) {
            return;
        }

        $value = $this->request->getRawValue('pwa_app_name');
        if (!is_string($value)) {
            $this->response->html(t('Invalid app name.'), 400);
            return;
        }

        $name = mb_substr(trim($value), 0, 64, 'UTF-8');

        if ($this->configModel->save(['pwa_app_name' => $name === '' ? 'Kanboard' : $name])) {
            $this->flash->success(t('Settings saved successfully.'));
        } else {
            $this->flash->failure(t('Unable to save your settings.'));
        }

        $this->redirectToSettings();
    }

    public function uploadIcon(): void
    {
        if (!$this->requirePostWithCsrf()) {
            return;
        }

        try {
            $path = $this->validateIconUpload($this->request->getFileInfo('icon'));
            $this->container['pwaIconStore']->save($path);
            $this->flash->success(t('App icon uploaded.'));
        } catch (InvalidArgumentException $exception) {
            $this->flash->failure(t($exception->getMessage()));
        } catch (ObjectStorageException | RuntimeException) {
            $this->flash->failure(t('Unable to save the app icon.'));
        }

        $this->redirectToSettings();
    }

    public function removeIcon(): void
    {
        if (!$this->requirePostWithCsrf()) {
            return;
        }

        try {
            $this->container['pwaIconStore']->remove();
            $this->flash->success(t('App icon removed.'));
        } catch (ObjectStorageException | RuntimeException) {
            $this->flash->failure(t('Unable to remove the app icon.'));
        }

        $this->redirectToSettings();
    }

    private function validateIconUpload(array $file): string
    {
        $error = $file['error'] ?? UPLOAD_ERR_NO_FILE;
        if ($error === UPLOAD_ERR_INI_SIZE || $error === UPLOAD_ERR_FORM_SIZE) {
            throw new InvalidArgumentException('The icon must be 2 MB or smaller.');
        }
        $path = $file['tmp_name'] ?? '';
        if ($error !== UPLOAD_ERR_OK || !is_string($path) || $path === '') {
            throw new InvalidArgumentException('Upload a PNG or JPEG image.');
        }

        $bytes = @filesize($path);
        if ($bytes === false) {
            throw new InvalidArgumentException('Upload a PNG or JPEG image.');
        }
        if ($bytes > self::MAX_ICON_BYTES) {
            throw new InvalidArgumentException('The icon must be 2 MB or smaller.');
        }

        $image = @getimagesize($path);
        if ($image === false || !in_array($image[2], [IMAGETYPE_PNG, IMAGETYPE_JPEG], true)) {
            throw new InvalidArgumentException('Upload a PNG or JPEG image.');
        }
        [$width, $height] = $image;
        if ($width !== $height) {
            throw new InvalidArgumentException('The icon must be square.');
        }
        if ($width < 512) {
            throw new InvalidArgumentException('The icon must be at least 512 × 512 pixels.');
        }
        if ($width > 4096) {
            throw new InvalidArgumentException('The icon must be 4096 × 4096 pixels or smaller.');
        }

        return $path;
    }

    private function requirePostWithCsrf(): bool
    {
        if (!$this->request->isPost()) {
            $this->response->withHeader('Allow', 'POST')->status(405);
            return false;
        }

        $this->checkCSRFForm();
        return true;
    }

    private function redirectToSettings(): void
    {
        $this->response->redirect($this->helper->url->to('PwaSettingsController', 'show', ['plugin' => 'Pwa']));
    }
}
