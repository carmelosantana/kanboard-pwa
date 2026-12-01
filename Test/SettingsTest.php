<?php

use Kanboard\Core\Controller\Runner;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Core\ObjectStorage\ObjectStorageInterface;
use Kanboard\Core\Security\Role;
use Kanboard\Core\Session\SessionManager;
use Kanboard\Plugin\Pwa\Controller\PwaSettingsController;
use Kanboard\Plugin\Pwa\Plugin;
use KanboardTests\units\Base;

class SettingsTest extends Base
{
    private const SHOW_URL = '/kanboard/?controller=PwaSettingsController&action=show&plugin=Pwa';
    private ?string $uploadPath = null;

    protected function setUp(): void
    {
        parent::setUp();
        $this->container['sessionManager'] = $this->createStub(SessionManager::class);
        $this->container['cspRules'] = [];
        $this->container['harborTheme'] = new class {
            public function colors(): array
            {
                return ['light' => '#f8f5f2', 'dark' => '#080f17'];
            }
        };
        (new Plugin($this->container))->initialize();
    }

    protected function tearDown(): void
    {
        if ($this->uploadPath !== null) {
            unlink($this->uploadPath);
        }
        parent::tearDown();
    }

    public function testAdminSeesSettingsAndReadinessGuide(): void
    {
        $this->assertTrue(class_exists(PwaSettingsController::class), 'The settings controller is missing.');
        $this->signIn(Role::APP_ADMIN);
        $response = $this->dispatch('show');
        $this->assertSame(200, $this->responseProperty($response, 'httpStatusCode'));

        $html = $this->responseProperty($response, 'httpBody');
        $this->assertMatchesRegularExpression('/<h2>Pwa<\/h2>/', $html);
        $this->assertStringContainsString('name="pwa_app_name"', $html);
        $this->assertStringContainsString('name="csrf_token"', $html);
        $this->assertStringContainsString('data-slot="settings-page"', $html);
        $this->assertSame(3, substr_count($html, 'data-pwa-check='));
        $visibleText = html_entity_decode($html, ENT_QUOTES, 'UTF-8');
        foreach ([
            'Secure context', 'Manifest', 'Service worker', 'HTTPS guide',
            "Let's Encrypt", 'Cloudflare Tunnel', 'Tailscale serve', 'localhost counts as secure for testing',
        ] as $text) {
            $this->assertStringContainsString($text, $visibleText);
        }
        $this->assertStringContainsString('/kanboard/plugins/Pwa/Assets/readiness.js', $html);
    }

    public static function names(): iterable
    {
        yield 'trimmed' => ["  Team Board \t", 'Team Board'];
        yield 'capped as characters' => ['  '.str_repeat('é', 65), str_repeat('é', 64)];
        yield 'blank' => [" \t ", 'Kanboard'];
        yield 'zero' => ['0', '0'];
    }

    /** @dataProvider names */
    public function testAdminCanSaveName(string $name, string $expected): void
    {
        $this->signIn(Role::APP_ADMIN);
        $response = $this->dispatch('save', [
            'csrf_token' => $this->container['token']->getCSRFToken(),
            'pwa_app_name' => $name,
        ]);

        $this->assertSame($expected, $this->container['configModel']->get('pwa_app_name'));
        $this->assertSame(
            self::SHOW_URL,
            $this->responseProperty($response, 'httpHeaders')['Location']
        );
    }

    public static function iconActions(): iterable
    {
        yield 'upload' => ['uploadIcon'];
        yield 'remove' => ['removeIcon'];
    }

    /** @dataProvider iconActions */
    public function testIconActionsRequirePostAndValidCsrf(string $action): void
    {
        $this->signIn(Role::APP_ADMIN);
        $this->assertTrue($this->container['configModel']->save(['pwa_icon_version' => 'existing']));
        $storage = $this->createMock(ObjectStorageInterface::class);
        $storage->expects($this->never())->method('put');
        $storage->expects($this->never())->method('remove');
        $this->container['objectStorage'] = $storage;
        $files = ['icon' => $this->iconUpload('imagepng', 512, 512)];

        $response = $this->dispatch($action, $this->csrfPost(), $files, 'GET');
        $this->assertSame(405, $this->responseProperty($response, 'httpStatusCode'));
        $this->assertSame('POST', $this->responseProperty($response, 'httpHeaders')['Allow']);

        foreach (self::invalidTokens() as [$post]) {
            $response = $this->dispatch($action, $post, $files);
            $this->assertSame(403, $this->responseProperty($response, 'httpStatusCode'));
        }

        $this->assertSame('existing', $this->container['configModel']->get('pwa_icon_version'));
    }

    public function testAdminCanUploadAnIconWithUnrelatedClientMetadata(): void
    {
        $this->signIn(Role::APP_ADMIN);
        $storage = $this->createMock(ObjectStorageInterface::class);
        $storage->expects($this->exactly(5))->method('put')->willReturn(true);
        $this->container['objectStorage'] = $storage;
        $upload = $this->iconUpload('imagepng', 512, 512);
        $upload['name'] = 'upload.txt';
        $upload['type'] = 'text/plain';
        $response = $this->dispatch('uploadIcon', $this->csrfPost(), ['icon' => $upload]);

        $this->assertMatchesRegularExpression('/^[0-9a-f]{12}$/', $this->container['configModel']->get('pwa_icon_version'));
        $this->assertNotSame('', $this->container['flash']->getMessage('success'));
        $this->assertSame(self::SHOW_URL, $this->responseProperty($response, 'httpHeaders')['Location']);
    }

    public static function rejectedIconUploads(): iterable
    {
        yield 'GIF claiming to be PNG' => ['imagegif', 512, 512, 'Upload a PNG or JPEG image.'];
        yield 'text claiming to be PNG' => [null, 0, 0, 'Upload a PNG or JPEG image.'];
        yield 'not square' => ['imagepng', 600, 500, 'The icon must be square.'];
        yield 'too small' => ['imagepng', 256, 256, 'The icon must be at least 512 × 512 pixels.'];
        yield 'too many bytes' => ['imagepng', 512, 512, 'The icon must be 2 MB or smaller.', true];
        yield 'too many pixels' => ['imagepng', 5000, 5000, 'The icon must be 4096 × 4096 pixels or smaller.'];
        yield 'incomplete upload' => ['imagepng', 512, 512, 'Upload a PNG or JPEG image.', false, UPLOAD_ERR_PARTIAL];
        yield 'PHP file size limit' => [null, 0, 0, 'The icon must be 2 MB or smaller.', false, UPLOAD_ERR_INI_SIZE];
    }

    /** @dataProvider rejectedIconUploads */
    public function testRejectedUploadPreservesIcon(
        ?string $encode,
        int $width,
        int $height,
        string $message,
        bool $overByteLimit = false,
        int $error = UPLOAD_ERR_OK
    ): void {
        $this->signIn(Role::APP_ADMIN);
        $this->assertTrue($this->container['configModel']->save(['pwa_icon_version' => 'existing']));
        $this->expectIconStoreUnused();
        $upload = $this->iconUpload($encode, $width, $height);
        $upload['error'] = $error;
        if ($overByteLimit) {
            file_put_contents($upload['tmp_name'], str_repeat(' ', 2 * 1024 * 1024), FILE_APPEND);
        } else {
            $this->assertLessThan(2 * 1024 * 1024, filesize($upload['tmp_name']));
        }

        $response = $this->dispatch('uploadIcon', $this->csrfPost(), ['icon' => $upload]);

        $this->assertSame('existing', $this->container['configModel']->get('pwa_icon_version'));
        $this->assertSame($message, $this->container['flash']->getMessage('failure'));
        $this->assertSame(self::SHOW_URL, $this->responseProperty($response, 'httpHeaders')['Location']);
    }

    public function testAdminCanRemoveTheIcon(): void
    {
        $this->signIn(Role::APP_ADMIN);
        $this->assertTrue($this->container['configModel']->save(['pwa_icon_version' => 'existing']));
        $storage = $this->createMock(ObjectStorageInterface::class);
        $storage->method('get')->willReturn('stored PNG');
        $storage->expects($this->exactly(5))->method('remove')->willReturn(true);
        $this->container['objectStorage'] = $storage;

        $response = $this->dispatch('removeIcon', $this->csrfPost());

        $this->assertSame('', $this->container['configModel']->get('pwa_icon_version'));
        $this->assertSame(self::SHOW_URL, $this->responseProperty($response, 'httpHeaders')['Location']);
    }

    public function testSettingsShowTheUploadFormAndDefaultIcon(): void
    {
        $this->signIn(Role::APP_ADMIN);
        $page = $this->settingsPage();
        $upload = $page->query('//form[contains(@action, "action=uploadIcon") and @method="post" and @enctype="multipart/form-data"]');
        $this->assertCount(1, $upload);
        $file = $page->query('.//input[@name="icon" and @type="file" and @accept="image/png,image/jpeg"]', $upload->item(0));
        $this->assertCount(1, $file);
        $this->assertCount(1, $page->query('.//label[@for="'.$file->item(0)->getAttribute('id').'"]', $upload->item(0)));
        $this->assertTrue($this->container['token']->validateCSRFToken(
            $page->evaluate('string(.//input[@name="csrf_token"]/@value)', $upload->item(0))
        ));
        $this->assertStringContainsString('Square PNG or JPEG, at least 512 × 512 pixels.', $page->document->textContent);
        $this->assertCount(1, $page->query('//img[@src="/kanboard/plugins/Pwa/Assets/icons/icon-192.png"]'));
        $this->assertCount(0, $page->query('//form[contains(@action, "action=removeIcon")]'));
    }

    public function testSettingsShowTheCustomIconAndRemoveButton(): void
    {
        $this->signIn(Role::APP_ADMIN);
        $this->assertTrue($this->container['configModel']->save(['pwa_icon_version' => '123456abcdef']));
        $page = $this->settingsPage();
        $src = '/kanboard/?controller=PwaController&action=icon&plugin=Pwa&name=icon-192&v=123456abcdef';
        $this->assertCount(1, $page->query('//img[@src="'.$src.'"]'));

        $remove = $page->query('//form[contains(@action, "action=removeIcon") and @method="post"]');
        $this->assertCount(1, $remove);
        $this->assertCount(1, $page->query('.//button[@type="submit" and normalize-space(.)="Remove"]', $remove->item(0)));
        $this->assertTrue($this->container['token']->validateCSRFToken(
            $page->evaluate('string(.//input[@name="csrf_token"]/@value)', $remove->item(0))
        ));
    }

    public static function invalidTokens(): iterable
    {
        yield 'missing' => [[]];
        yield 'invalid' => [['csrf_token' => 'invalid']];
    }

    /** @dataProvider invalidTokens */
    public function testSaveWithoutValidTokenLeavesNameUntouched(array $token): void
    {
        $this->signIn(Role::APP_ADMIN);
        $this->assertTrue($this->container['configModel']->save(['pwa_app_name' => 'Existing name']));

        $response = $this->dispatch('save', $token + ['pwa_app_name' => 'Different name']);

        $this->assertSame(403, $this->responseProperty($response, 'httpStatusCode'));
        $this->assertSame('Existing name', $this->container['configModel']->get('pwa_app_name'));
    }

    public function testNonAdminCannotViewOrSaveSettings(): void
    {
        $this->signIn(Role::APP_USER);
        $response = $this->dispatch('show');
        $this->assertSame(403, $this->responseProperty($response, 'httpStatusCode'));
        $this->assertStringNotContainsString('Assets/readiness.js', $this->responseProperty($response, 'httpBody'));

        $response = $this->dispatch('save', [
            'csrf_token' => $this->container['token']->getCSRFToken(),
            'pwa_app_name' => 'Different name',
        ]);
        $this->assertSame(403, $this->responseProperty($response, 'httpStatusCode'));
    }

    public function testSidebarLinkIsVisibleOnlyToAdmins(): void
    {
        $templateHook = $this->container['template']->hook;
        $this->signIn(Role::APP_ADMIN);
        $this->assertStringContainsString('>Pwa</a>', $templateHook->render('template:config:sidebar'));
        $this->signIn(Role::APP_USER);
        $this->assertStringNotContainsString('PwaSettingsController', $templateHook->render('template:config:sidebar'));
    }

    private function signIn(string $role): void
    {
        $userModel = $this->container['userModel'];
        $userId = $userModel->create(['username' => 'pwa-'.$role, 'role' => $role]);
        $this->assertGreaterThan(0, $userId);
        $this->container['userSession']->initialize($userModel->getById($userId));
    }

    private function csrfPost(): array
    {
        return ['csrf_token' => $this->container['token']->getCSRFToken()];
    }

    private function expectIconStoreUnused(): void
    {
        $this->container['pwaIconStore'] = function () {
            $this->fail('The icon store must not be used for rejected requests.');
        };
    }

    private function iconUpload(?string $encode, int $width, int $height): array
    {
        $this->uploadPath = tempnam(sys_get_temp_dir(), 'pwa-upload-');
        if ($encode === null) {
            file_put_contents($this->uploadPath, 'plain text');
        } else {
            $image = imagecreate($width, $height);
            imagecolorallocate($image, 30, 60, 90);
            $this->assertTrue($encode($image, $this->uploadPath));
        }

        return ['tmp_name' => $this->uploadPath, 'name' => 'icon.png', 'type' => 'image/png', 'size' => 1, 'error' => UPLOAD_ERR_OK];
    }

    private function settingsPage(): DOMXPath
    {
        $html = $this->responseProperty($this->dispatch('show'), 'httpBody');
        $document = new DOMDocument();
        $document->loadHTML('<?xml encoding="UTF-8">'.$html, LIBXML_NOERROR | LIBXML_NOWARNING | LIBXML_NONET);
        return new DOMXPath($document);
    }

    private function dispatch(string $action, array $post = [], array $files = [], ?string $method = null): Response
    {
        $query = ['controller' => 'PwaSettingsController', 'action' => $action, 'plugin' => 'Pwa'];
        $this->container['request'] = new Request($this->container, [
            'PHP_SELF' => '/kanboard/index.php',
            'REQUEST_METHOD' => $method ?? ($action === 'show' ? 'GET' : 'POST'),
            'REQUEST_URI' => '/kanboard/?'.http_build_query($query),
        ], $query, $post, $files);
        $response = $this->getMockBuilder(Response::class)
            ->setConstructorArgs([$this->container])
            ->onlyMethods(['send'])
            ->getMock();
        $response->expects($this->once())->method('send');
        $this->container['response'] = $response;

        $this->container['router']->dispatch();
        (new Runner($this->container))->execute();

        return $response;
    }

    private function responseProperty(Response $response, string $name): mixed
    {
        return (new ReflectionProperty(Response::class, $name))->getValue($response);
    }
}
