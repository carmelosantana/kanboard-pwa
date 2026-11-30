<?php

namespace Kanboard\Plugin\Pwa\Controller;

use Kanboard\Controller\BaseController;

class PwaSettingsController extends BaseController
{
    public function show(): void
    {
        $this->response->html($this->helper->layout->config('Pwa:settings/show', [
            'title' => t('Settings').' &gt; Pwa',
            'values' => ['pwa_app_name' => $this->configModel->get('pwa_app_name', 'Kanboard')],
        ]));
    }

    public function save(): void
    {
        if (!$this->request->isPost()) {
            $this->response->withHeader('Allow', 'POST')->status(405);
            return;
        }

        $this->checkCSRFForm();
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

        $this->response->redirect($this->helper->url->to('PwaSettingsController', 'show', ['plugin' => 'Pwa']));
    }
}
