# 开发与测试

安装和使用请查看 [README](README.md)。提交改动前请用模拟排期验证各模式。请勿在测试中登录真实账号或向学校提交订单。

## 项目结构

| 位置 | 用途 |
| --- | --- |
| `extension/sidepanel.*` | 侧边栏与桌面版共用的设置、场次和日志界面 |
| `extension/sports.js`、`extension/catalog.json` | 目录、排期、健身房名额和场次匹配 |
| `extension/rules.js`、`extension/controller.js` | 配置校验、任务调度、停止和结果核对 |
| `extension/content.js`、`extension/api.js` | 与学校预约页交互，处理查询和用户授权的提交 |
| `desktop.py` | 使用 Playwright Chromium 加载本地扩展 |
| `extension/tests/`、`tests/` | 模拟页面、浏览器回归测试和发布检查。旧网球界面仅用于回归测试 |

## 本地验证

使用 Node.js 24 和 Python 3.12，在仓库根目录运行。

```powershell
python -m pip install -r requirements.txt
python -m playwright install chromium
node --test "extension/tests/*.test.js"
python -X utf8 -m unittest discover -s tests
python -X utf8 extension/tests/sports_smoke.py
python -X utf8 extension/tests/browser_smoke.py
python -X utf8 package_store.py
```

浏览器测试使用临时资料和模拟响应。测试截图位于 `build/`。打包脚本读取 `extension/manifest.json` 中的版本，仅将运行所需的文件写入 `dist/sjtu-sports-<版本>.zip`。不要提交浏览器资料、日志、凭据或含个人数据的测试样本。

## 维护者发布流程

[Chrome 商店工作流](.github/workflows/chrome-web-store.yml) 仅由维护者在原仓库的 `main` 分支手动触发。推送代码不会自动上传或送审。

| 操作 | 效果 |
| --- | --- |
| `package` | 测试并生成 ZIP 和 SHA256SUMS |
| `check` | 只读检查商店连接、当前发布及送审状态 |
| `upload` | 上传新包，保留为草稿 |
| `submit` | 重新打包、上传并送审，获批后需手动发布 |

先核对版本号和商店状态。已有审核中或获批待发布的版本时，工作流会停止上传。若同一版本已用 `upload` 上传，请在商店后台提交现有草稿，避免重复上传。

工作流使用 GitHub OIDC 和仓库变量 `CWS_WORKLOAD_IDENTITY_PROVIDER`、`CWS_SERVICE_ACCOUNT`、`CWS_PUBLISHER_ID`。请勿向仓库写入服务账号密钥。修改数据处理行为时，同时检查 [隐私政策](PRIVACY.md)、商店披露和[公开政策页面](https://gist.github.com/VonSkylar/316f2d538a52089abb65a4730b9f1e13)。
