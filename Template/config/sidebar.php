<?php if ($this->user->isAdmin()): ?>
    <li <?= $this->app->checkMenuSelection('PwaSettingsController', 'show', 'Pwa') ?>>
        <?= $this->url->link('Pwa', 'PwaSettingsController', 'show', ['plugin' => 'Pwa']) ?>
    </li>
<?php endif ?>
