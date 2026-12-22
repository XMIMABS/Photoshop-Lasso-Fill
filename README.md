# Photoshop Lasso Fill · 套索填充与多图层液化

小默IMABS 开发的 Photoshop CEP 面板，永久免费开源。用套索圈出色块，松手填入前景色。要同时调整线稿和上色层时，可以在一个液化窗口里操作，确认后各层仍然分开。

**[下载安装包](https://github.com/XMIMABS/Photoshop-Lasso-Fill/releases/latest)** · [B 站演示｜一键多图层液化 + 套索上色（2 分 49 秒）](https://www.bilibili.com/video/BV1okHZ6LENc/)

## 安装到 Windows

1. 在 Releases 的 Assets 中下载 **Photoshop-LassoFill-1.1.1.zip**，解压并完全退出 Photoshop。
2. 找到 Photoshop.exe 所在文件夹，进入 `Required\CEP\extensions\`。复制解压出的 **Photoshop-LassoFill** 文件夹到这里。最终应能看到 `extensions\Photoshop-LassoFill\CSXS\manifest.xml`。升级时先把旧版移出扩展目录，避免同一面板加载两次。
3. 启动 Photoshop，选择 **窗口 → 扩展功能（旧版）→ 套索填充 / 液化**。部分版本菜单名为「扩展功能」。
4. 卸载时退出 Photoshop，移除上述插件文件夹即可。

**提示“未经正确签署”时**，本包是未签名的 CEP 扩展。若你接受加载未签名扩展的风险，可在 Windows 注册表编辑器中找到当前 CEP 版本对应的 `HKEY_CURRENT_USER\Software\Adobe\CSXS.<主版本号>`（例如 CSXS.12），记录原值，将字符串值 `PlayerDebugMode` 设为 `1`，重启 Photoshop。此设置影响该版本的其他扩展，只加载可信来源。停用时恢复原值，原先没有该值则删除新建的值并重启。安装包不会自动修改系统设置。

## 用套索铺色

1. 新建普通像素图层，选好前景色。按 **L** 选择套索工具，也支持多边形和磁性套索。
2. 点击「套索填充」切到开，等面板识别出套索，再圈选。已经存在的选区不会在切换工具时被填入。
3. 默认保留选区。连续铺色时可取消勾选「填充后保留选区」，也可按 **Ctrl+D** 取消选区。用完再点一次关闭。面板会记住开关和勾选状态。

面板约每 60 毫秒检查一次选区边界。连续两次外接矩形相同的选区可能只填一次。**Ctrl+A** 全选和边界覆盖整张画布的选区会被跳过。请避开背景、文字和智能对象层。锁定透明像素时只给已有像素上色。

## 让多层一起液化

先保存副本。按住 **Ctrl** 点选多个图层，或用 **Shift** 连选，点击「一键多图层液化」。插件用临时智能对象预览，每次从空白变形网格开始。点确定后逐层应用同一网格，点取消则清理临时层。查看面板中的成功数和失败层名。

- 支持普通像素层和智能对象，其他类型会跳过。调整层、填充层可先转成智能对象。
- **普通层的像素会直接改变**。确认后会尝试解除透明像素锁和位置锁，且不会自动恢复。全部锁定的层可能失败。原先隐藏的参与层可能变为可见。
- **Ctrl+Z** 可逐步撤销。涉及多层时请检查历史记录。L、Ctrl 和 Shift 都是 Photoshop 原有操作，插件没有额外注册全局快捷键。

## 版本与验证

原版 v1.1.0 说明列出 Photoshop 2020 及以上，液化依赖智能滤镜。需要支持旧版 CEP 的桌面版 Photoshop。2020 的液化兼容性、macOS 和其他版本未在本次发布中验证。

v1.1.1 延续原版功能，直接使用 CEP 内置接口，兼容没有 JSON 对象的 ExtendScript 环境。未附带 Adobe 的 CSInterface.js、原图标或注册表工具。

在 Windows Photoshop 2025（26.5.0）临时文档中，已测试填充、选区保留与取消、全画布判断、模拟取消液化和两层无位移网格回放。未覆盖实际面板加载、手绘拖动或交互式液化。

## 源码与许可

安装包中的 Photoshop-LassoFill 就是可读源码，无需编译。GitHub 自动生成的 Source code 另有一层仓库目录。只复制含 CSXS 的插件目录即可。

- [client](Photoshop-LassoFill/client) 提供面板界面、主题、状态记忆和轮询。
- [host/index.jsx](Photoshop-LassoFill/host/index.jsx) 在 Photoshop 内执行选区填充与液化。
- [CSXS/manifest.xml](Photoshop-LassoFill/CSXS/manifest.xml) 定义宿主、面板入口和版本。

© 2026 小默IMABS · [MIT 许可证](LICENSE)。Photoshop 需自行安装，其软件及运行环境不在本项目许可范围内。
