<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="pwa-offline-page" content="1">
    <meta name="pwa-probe" content="<?= $this->text->e($this->url->to('PwaController', 'manifest', ['plugin' => 'Pwa'])) ?>">
    <meta name="pwa-home" content="<?= $this->text->e($basePath) ?>">
    <title><?= $this->text->e($appName) ?></title>
    <style>
        :root {
            color-scheme: light dark;
            background-color: light-dark(<?= $colors['light'] ?>, <?= $colors['dark'] ?>);
            color: CanvasText;
        }
        body {
            box-sizing: border-box;
            display: grid;
            place-items: center;
            min-height: 100vh;
            min-height: 100svh;
            margin: 0;
            padding: max(1rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right))
                     max(1rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left));
            font: 1rem/1.5 system-ui, sans-serif;
            text-align: center;
        }
        a {
            display: inline-block;
            padding: 0.625rem 1.5rem;
            border: 1px solid currentColor;
            border-radius: 0.5rem;
            color: inherit;
        }
    </style>
</head>
<body>
    <main>
        <h1><?= $this->text->e($appName) ?></h1>
        <p>You're offline</p>
        <a href="<?= $this->text->e($basePath) ?>">Retry</a>
    </main>
    <script src="<?= $this->text->e($basePath) ?>plugins/Pwa/Assets/offline.js?v=<?= $this->text->e(\Kanboard\Plugin\Pwa\Plugin::VERSION) ?>"></script>
</body>
</html>
