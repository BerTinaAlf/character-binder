# Character Binder · 角色册

让玩家在同一台 Foundry VTT 服务器的不同世界中使用自己的角色。GM 确认账号归属，玩家自行保存、预览和带入 PC。角色卡沿用游戏系统的原生界面。

**作者**　法师鹅肝

**测试环境**　Foundry VTT 14.370 · D&D 5e 6.1.2

## 安装

在 Foundry 设置页进入「附加模组 → 安装模组」，将下方链接粘贴到 Manifest URL 输入框。

```text
https://raw.githubusercontent.com/BerTinaAlf/character-binder/main/character-binder/module.json
```

1. 安装 Character Binder，出现依赖提示后选择「自动安装依赖」。
2. 进入需要共享角色的世界，在「管理模组」中同时启用 Character Binder 和 Character Binder Data。
3. 打开右侧角色目录，点击「Character Binder · 角色册」。

如果需要单独安装前置模组，可使用 [Character Binder Data 安装清单](https://raw.githubusercontent.com/BerTinaAlf/character-binder/main/character-binder-data/module.json)。

## 第一次使用

- **绑定账号**　GM 在「账号绑定」中选择玩家，首次使用选「新建同名档案」。来到新世界时选择已有档案。同名匹配须经 GM 确认。
- **保存角色**　在角色目录右键点击自己拥有的 PC，选择「保存至角色册」。多个玩家共同控制一张卡时，首次保存由 GM 指定归属。更新存档会覆盖上一份记录。
- **带入世界**　点击角色名打开当前世界的原生角色卡或预览其他世界的存档。选择「带入世界」即可创建角色。没有创建权限的玩家可向 GM 申请导入。
- **展示角色**　点击聊天气泡，确认后向全团展示立绘、姓名和职业等级。请勿把完整角色档案当作展示卡公开发送。
- **删除存档**　在角色旁点击「…」。玩家可选择「申请删除」，由在线主 GM 确认。正式 GM 可以选择「删除存档」并确认。删除会移除同一服务器所有世界共用的这份存档，保留已有角色卡、控制权限和账号绑定。此操作无法撤销，需要备份时请先导出 JSON。原角色卡保留历史标记，再次入册时请由 GM 操作。
- **跨服携带**　从角色的「…」菜单导出 JSON。目标服务器的 GM 选中接收玩家的档案，点击「读取档案」，确认后再带入世界。只读取来自可信来源、规则系统相同且不超过 8 MB 的文件。图片、外部资源和其他模组需要另行准备。

## GM 维护

使用共享角色册时需要一位正式 GM 在线，并允许玩家使用「查询用户」（Query User）权限。当前版本支持类型为 `character` 的 PC。调整档案归属不会自动修改已有角色的控制权限。

Character Binder Data 负责存储玩家绑定和存档。请保持档案库的默认访问权限，停服后定期备份 `Data/modules/character-binder-data/storage/`。更新主模组时请保留这个目录。不要将运行中的档案库上传到公开仓库。
