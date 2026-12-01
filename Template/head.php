<?php
['colors' => $colors, 'workerUrl' => $workerUrl, 'touchIconUrl' => $touchIconUrl] = $getPwaHeadData();
$scope = $this->url->dir();
$assets = $scope.'plugins/Pwa/Assets/';
?>
<link rel="manifest" href="<?= $this->text->e($this->url->to('PwaController', 'manifest', ['plugin' => 'Pwa'])) ?>">
<meta name="theme-color" content="<?= $colors['light'] ?>" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="<?= $colors['dark'] ?>" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-title" content="<?= $this->text->e($this->app->config('pwa_app_name', 'Kanboard')) ?>">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="apple-touch-icon" sizes="180x180" href="<?= $this->text->e($touchIconUrl) ?>" data-pwa>
<meta name="pwa-worker" content="<?= $this->text->e($workerUrl) ?>">
<meta name="pwa-scope" content="<?= $this->text->e($scope) ?>">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<script src="<?= $this->text->e($assets) ?>viewport.js"></script>
