<?php

use Kanboard\Core\Controller\Runner;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Core\ObjectStorage\ObjectStorageInterface;
use Kanboard\Core\Security\AccessMap;
use Kanboard\Core\Security\Role;
use Kanboard\Core\Session\SessionManager;
use Kanboard\Plugin\Pwa\Plugin;
use KanboardTests\units\Base;

class AccessTest extends Base
{
    private const PUBLIC_ACTIONS = ['worker', 'manifest', 'offline', 'icon'];

    protected function setUp(): void
    {
        parent::setUp();
        (new Plugin($this->container))->initialize();
    }

    public function testOnlyAppShellActionsArePublic(): void
    {
        $authorization = $this->container['applicationAuthorization'];
        $map = (new ReflectionProperty(AccessMap::class, 'map'))->getValue($this->container['applicationAccessMap']);
        $registeredActions = array_keys($map['pwacontroller'] ?? []);
        $actions = array_unique(array_merge(self::PUBLIC_ACTIONS, $registeredActions, ['show', '*']));

        foreach ($actions as $action) {
            $this->assertSame(
                in_array($action, self::PUBLIC_ACTIONS, true),
                $authorization->isAllowed('PwaController', $action, Role::APP_PUBLIC),
                'PwaController::'.$action
            );
        }
    }

    public function testSettingsActionsAreAdminOnly(): void
    {
        $authorization = $this->container['applicationAuthorization'];
        foreach (['show', 'save'] as $action) {
            $this->assertFalse($authorization->isAllowed('PwaSettingsController', $action, Role::APP_PUBLIC), $action);
        }

        foreach (['show', 'save'] as $action) {
            $this->assertTrue($authorization->isAllowed('PwaSettingsController', $action, Role::APP_ADMIN), $action);
            $this->assertFalse($authorization->isAllowed('PwaSettingsController', $action, Role::APP_MANAGER), $action);
            $this->assertFalse($authorization->isAllowed('PwaSettingsController', $action, Role::APP_USER), $action);
        }
    }

    public static function publicActions(): iterable
    {
        foreach (self::PUBLIC_ACTIONS as $action) {
            yield $action => [$action];
        }
    }

    /** @dataProvider publicActions */
    public function testPublicBodyOmitsSessionData(string $action): void
    {
        $username = 'pwa-access-audit-user';
        $userModel = $this->container['userModel'];
        $userId = $userModel->create(['username' => $username, 'role' => Role::APP_USER]);
        $this->assertGreaterThan(0, $userId);
        $this->container['userSession']->initialize($userModel->getById($userId));
        $this->container['harborTheme'] = new class {
            public function colors(): array
            {
                return ['light' => '#f8f5f2', 'dark' => '#080f17'];
            }
        };

        $query = ['controller' => 'PwaController', 'action' => $action, 'plugin' => 'Pwa'];
        if ($action === 'icon') {
            $query += ['name' => 'icon-192', 'v' => '123456abcdef'];
            $this->assertTrue($this->container['configModel']->save(['pwa_icon_version' => $query['v']]));
            $png = file_get_contents(__DIR__.'/../Assets/icons/icon-192.png');
            $storage = $this->createStub(ObjectStorageInterface::class);
            $storage->method('get')->willReturn($png);
            $this->container['objectStorage'] = $storage;
        }
        $this->container['request'] = new Request($this->container, [
            'PHP_SELF' => '/kanboard/index.php',
            'REQUEST_METHOD' => 'GET',
            'REQUEST_URI' => '/kanboard/?'.http_build_query($query),
        ], $query);
        $this->container['sessionManager'] = $this->createStub(SessionManager::class);
        $this->container['cspRules'] = [];

        $response = $this->getMockBuilder(Response::class)
            ->setConstructorArgs([$this->container])
            ->onlyMethods(['send', 'redirect'])
            ->getMock();
        $response->expects($this->once())->method('send');
        $response->expects($this->never())->method('redirect');
        $this->container['response'] = $response;

        $this->container['router']->dispatch();
        (new Runner($this->container))->execute();

        $this->assertSame($username, $this->container['userSession']->getUsername());
        $this->assertSame(200, (new ReflectionProperty(Response::class, 'httpStatusCode'))->getValue($response));
        $body = (new ReflectionProperty(Response::class, 'httpBody'))->getValue($response);
        $this->assertNotEmpty($body);
        $this->assertStringNotContainsString($username, $body);
        $this->assertStringNotContainsString('csrf_token', $body);
        if ($action === 'icon') {
            $this->assertSame($png, $body);
        }
    }
}
