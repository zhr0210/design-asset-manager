---
version: alpha
name: DAM — Gallery & Glass
description: 以Apple网页参考的系统字体、中性色和克制强调为基础，结合DAM桌面素材浏览、检查与原生悬浮参考的设计系统。
colors:
  primary: "#1d1d1f"
  on-primary: "#ffffff"
  canvas: "#f5f5f7"
  surface: "#ffffff"
  surface-soft: "#f2f2f5"
  ink: "#1d1d1f"
  muted: "#6e6e73"
  border: "#d9d9de"
  accent: "#0071e3"
  on-accent: "#ffffff"
  accent-soft: "rgba(60,60,67,0.10)"
  link: "#0066cc"
  positive: "#267447"
  warning: "#8a5400"
  danger: "#b32937"
  glass: "rgba(255,255,255,0.62)"
  glass-edge: "rgba(255,255,255,0.85)"
  glass-control: "rgba(255,255,255,0.58)"
  glass-popup: "rgba(250,250,252,0.80)"
  glass-capsule: "rgba(120,120,128,0.10)"
  dark-glass-control: "rgba(44,44,48,0.58)"
  dark-glass-popup: "rgba(38,38,42,0.82)"
  dark-glass-capsule: "rgba(120,120,128,0.22)"
  gradient-lilac: "#ddd8f5"
  gradient-blue: "#d2e5f2"
  gradient-peach: "#f6e7de"
  dark-canvas: "#141416"
  dark-surface: "#1f1f22"
  dark-surface-soft: "#2b2b2f"
  dark-ink: "#f5f5f7"
  dark-muted: "#a5a5ab"
  dark-border: "#3a3a3f"
  dark-accent: "#0071e3"
  dark-on-accent: "#ffffff"
  dark-accent-soft: "rgba(235,235,245,0.13)"
  dark-glass: "rgba(44,44,48,0.62)"
  dark-glass-edge: "rgba(255,255,255,0.18)"
  dark-link: "#6cb8ff"
  dark-positive: "#8bd9a7"
  dark-warning: "#f1ca85"
  dark-danger: "#ffa2ac"
typography:
  title:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif'
    fontSize: 28px
    fontWeight: 650
    lineHeight: 1.25
    letterSpacing: -0.02em
  heading:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif'
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif'
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif'
    fontSize: 12px
    fontWeight: 600
    lineHeight: 1.5
  caption:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif'
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: 10px
  md: 16px
  card: 20px
  window: 24px
  full: 9999px
spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 24px
  xl: 32px
  xxl: 48px
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    height: 36px
    padding: 16px
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    height: 36px
  input:
    backgroundColor: "{colors.surface-soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: 40px
  asset-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
  toolbar:
    backgroundColor: "{colors.glass-control}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
  inspector:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
---

# DAM — Apple Gallery & Native Glass

本文件是DAM当前有效的设计系统：视觉语言、颜色、排版、布局、层次、形状、组件样式及通用反馈。主工作台、图片笔记和单素材卡片沿用统一的视觉语言。

本文件只维护设计规范，不承载界面系统的启动/路由接线、状态权威、通信、草稿恢复或退出实现说明；这些从[GUI系统说明](docs/subsystems/gui-shell.md)进入。功能流程见[工作台交互规格](docs/design/INTERACTIONS.md#workspace)。实际可用性见[当前状态](docs/handoff/CURRENT-STATE.md)，验收方法见[验收流程](docs/agents/ui-ux-acceptance.md)。文档职责按[文档维护规则](CONTRIBUTING.md#7-文档维护)划分。

## Overview

视觉基底来自用户提供的[Apple网页风格参考](docs/design/references/apple-web-style.source.md)：系统字体、白色与浅灰表面、清晰的黑灰文字层级、少量蓝色主要操作、克制的边框与阴影。它是一份网页风格提炼，原文标明测量与推荐包含解释、HTML例子为重建；不当作Apple官方macOS组件规范。

DAM呈现用户自己的素材。素材承担主要色彩和视觉吸引力，界面帮助浏览、比较、找回与复用。主工作台保持图标导航、素材网格、浮动工具和检查器；不套用营销页的80px标题、巨幅产品舞台或90px章节间距。

主工作台保持清晰的内容层。浮动操作采用克制的玻璃效果，图片与文字前景保持清晰。

## Colors

| 角色 | 规则 |
| --- | --- |
| 内容画布 | 浅灰`canvas`承托白色`surface`；图片框透明，不给每张作品增加白底或装饰边线 |
| 主要文字 | Apple参考的`ink: #1d1d1f`；次要说明使用`muted: #707070`，层级靠明度和字重区分 |
| 主要操作 | 系统强调色，默认Apple蓝；网页默认`accent: #0071e3`与白色`on-accent`，用于主要确认、创建等动作 |
| 普通工具与选择 | 中性灰；`accent-soft`与`dark-accent-soft`在本系统中表示中性选择底色，不用于蓝色主操作填充 |
| 错误与警告 | `danger`、`warning`配明确文字；成功、就绪、格式等常规徽标保持中性，不靠绿色表示全部可用 |
| 原生控件 | 跟随系统强调色、明暗与可访问性设置；不强制把用户更改的系统强调色恢复成蓝色 |

蓝色只突出主要操作，不覆盖整片背景、不把所有图标或选择状态染蓝。素材色板里的颜色是用户内容，不是UI主题色。图片保持原色，避免灰色或玻璃滤镜叠加到作品前景。

深色主题使用对应的`dark-*`角色，保持内容与工具层次。主工作台保留自身主题设置；原生悬浮窗随系统明暗。背景变化时，图片上的文字胶囊按实际对比选择深浅文字，不固定黑字。

## Typography

系统字体优先；网页使用系统字体栈与中文回退，原生控件使用系统文字样式。桌面标题、区块标题、正文、标签与次信息分别对应YAML中的`title`、`heading`、`body`、`label`、`caption`。

正文基准13px、行高1.6；标签与次信息基准12px。素材网格标题12px、次信息11px，局部图片标签10px。用字号、字重和留白建立层级，避免全界面加粗。长文件名单行截断，完整内容通过适用的提示或编辑入口呈现。

Apple参考的展示级字体转换为桌面信息密度，不用于工具栏或检查器。原生尺寸以pt表达，网页尺寸以CSS px表达，两者不直接互换。

## Layout

以4px为基础间距，8/12/16/24/32/48形成桌面节奏。相关控件按功能分组，内容区域少套容器；主要滚动与浮动操作层分开，避免多个狭小的嵌套滚动框。

### 主工作台与图片笔记

以下为已有桌面布局基准，单位CSS px。它保留DAM的信息密度，不照搬Apple网页营销版式。

| 部位 | 桌面布局基准 |
| --- | --- |
| 画布 | 浅色 #f5f5f7；深色 #17191f；填满应用内容区域 |
| 导航 | 宽 70，内距 20px 10px 14px；无右侧边线 |
| 导航按钮 | 46 × 46，圆角 15；图标 22；纵向间隔 18 |
| 品牌图标 | 35 × 35，圆角 12；下方留距 45 |
| 主内容 | 上 0、右 46、下 0、左 22；滚动区延伸至窗口顶部 |
| 浮动导航 | 顶距12、左28、右46；前进/后退与右侧添加图片为36px圆形玻璃按钮，无顶部文字与计数 |
| 素材滚动区 | 初始顶部留白68、水平4、底175；边界与画布顶部齐平，内容可从浮动按钮后滑过 |
| 网格 | 横间距 20，行间距 26；设计样例预览比例 480:560；信息区 66 |
| 布局密度 | 初值 330，范围 150–430，步进 10；是期望卡片宽度，不是固定宽度 |
| 图片容器 | 圆角 21、无装饰描边或选中外圈；图片 contain，不裁作品 |
| 多选操作条 | 悬浮top10、高40、左125、右100；不挡历史/添加按钮和素材复选框，内部水平滚动 |
| 图片信息 | 下距关系 10px 2px 0；标题 12px，次信息 11px；长文本省略 |
| 图片标签 | 左/下 11，右预留 62；胶囊间距 5；高至少 26、字号 10、内距 3px 9px |
| 底部操作区 | 相对主内容左 28、右 60、下 18；标签行与搜索行间距 10 |
| 标签行 | 最小高 36；按钮最小高 32、内距 5px 16px；水平滚动 |
| 搜索行 | 圆角 24，内距 10；搜索高 42、字号 15；整体通常高 62 |
| 快捷按钮 | 42 × 42、间距 9；菜单内距 9px 18px、字号 13 |
| 筛选弹层 | 底距 126、最大宽 410、内距 20、圆角 22 |
| 菜单弹层 | 靠右，底距 76、宽 300；超长内容内部滚动 |
| 尺寸滑条 | 22 × 108，右距 10，垂直居中；轨道宽 2，滑块 9；数值悬停/聚焦才显示 |
| 视觉文件夹 | 网格最小列宽 210、间距 35；对象高 200、最大宽 240；封面下名称与计数 |
| 详情侧栏 | 宽 316、最大 40vw；标题高 58；滚动内容内距 16px 20px 30px；预览高 215 |
| 画布工具 | 最小高 48，内距 7px 12px；工具 30 高、图标 14 |
| 笔记页条 | 高 82、内距 7px 15px；页卡最小宽 78、高 60、圆角 9 |


网格随窗口宽度适配。1050px以下侧栏基准280；720px以下属于辅助预览布局。前景作品等比显示，浮动工具不遮挡关键素材操作。

### 配置、任务与其他应用页面

主素材工作台使用窄图标导航。设置使用整页布局，占满主窗口，内部由分类导航与内容区组成，不叠加主页导航、工具条或素材搜索栏。设置内的功能共用控件尺度、中性色、材质及选中反馈；返回入口清晰可见，不另造装饰底板或另一套组件外观。

页面内部按内容职责布局：配置使用表单与分组，任务使用列表与进度，标签使用表格或列表，概览使用摘要。内部布局不套用素材网格的卡片比例、底部搜索或密度滑条；文字层级、间距及通用组件遵循同一设计系统。导航入口的分组与位置由工作台交互规格定义。

辅助页面只在内容区呈现一组页面标题、简短说明与主要操作。外壳不另设重复标题文字横条，不持续重复英文产品名与产品说明；保留系统窗口按钮与必要拖窗区域，内容标题避让窗口控件。

Browser以1024px与1440px内容宽度作为完整功能布局基准，配置、任务与其他应用页面同样可收缩至1024px；不以桌面窗口的最小内容宽度限制浏览器页面。macOS桌面保留当前最小窗口策略，核对最小与常用布局。更小浏览器宽度保留辅助预览布局，不据此宣称完整功能已验。

## Elevation & Depth

白色与浅灰的对比、留白和轻量边界区分内容层。主工作台卡片保持平静，避免厚阴影、内高光、整块渐变底托或作品装饰描边。低饱和渐变色仅作为可用配色材料，不铺满素材画布。

网页浮动搜索、菜单与标签分别采用20px/24px/14px背景模糊和1.04/1.02/1.02饱和度；浅/深底色分别为搜索40%/48%、弹层48%/58%、标签27%/32%。这些是网页内背景效果，不能表达桌面背后的原生光学材质。

## Shapes

采用柔和圆角和同心嵌套关系。网页圆角尺度为小控件10px、一般容器16px、卡片20px、窗口24px、胶囊完整圆角；素材网格图片容器21px、导航按钮15px。不同功能表面使用对应形状，不把每个内容块都做成胶囊。

原生按钮与窗口形状优先随系统组件调整，不用emoji代替关闭图标。画布中的作品本体不因容器形状被裁切；笔记画布与小缩略容器分别处理。

## Components

### 导航与工具栏

主工作台与辅助页面隐藏外壳标题文字横条，保留macOS红黄绿系统按钮，位置基准x16/y14；导航品牌及页面内容避让窗口按钮。辅助页面的标题、说明与主要操作在内容区呈现；悬浮窗使用其独立的紧凑/展开布局。

窄图标导航、轻量前后导航及浮动搜索保持素材优先。图标风格统一、低色彩干扰；常规工具用中性灰，主要确认或创建动作才用系统强调色。按钮保留键盘焦点提示。

素材查找控件集中在底部搜索区域，保留搜索框、当前查找方式与筛选入口；以图检索及索引维护使用按需展开的浮层，不增加常显顶部检索面板。顶部保留前后导航与添加素材，多选时使用该区域的悬浮操作条，避让导航、添加按钮与素材复选框。底部搜索行及顶部多选操作条的几何基准沿用Layout。

### 按钮、菜单与浮层

网页主要按钮遵循YAML的`button-primary`，普通工具与次要按钮保持轻量。菜单高度受可用空间约束，长内容可滚动；禁用、按下、悬停与焦点状态清晰可辨。

浮层使用合适的系统或网页材质与间距，不用CSS模糊冒充原生Liquid Glass。多个原生玻璃元素应保持一致的材质层次，避免重复套玻璃底板。

### 素材卡片与视觉文件夹

素材图片等比完整显示、无装饰描边或选中外圈；选择使用中性灰。标题、扩展名与可用尺寸的信息层级一致，不伪造未知尺寸。视觉文件夹露出2–3张成员预览，以半透明前盖及下方名称形成可识别对象，不复制外部参考中的品牌物件。

单素材卡片沿用同一颜色、字体、控件、明暗主题与材质回退规则；主要动作、普通工具和状态反馈保持对应的视觉角色，不使用独立硬编码的蓝紫渐变或固定浅色表面。它只呈现单份素材。

### 配色与颜色选择器

配色条以颜色本身呈现内容，不在下方重复排列HEX、百分比和操作说明；色值与占比可作悬停提示，测量来源使用简短徽标。

### 输入与状态呈现

文字输入使用明确但局部的容器，备注不套厚重面板。搜索聚焦显示输入光标，不增加内框、轮廓和聚焦阴影；其他按钮保留键盘焦点提示。标签候选浮层不被编辑器或滚动容器裁切。普通工具保留键盘可达性，输入控件的文本语义由模块交互规格定义。

加载、空内容、无匹配、错误及不可用分别呈现。错误不伪装成空库；状态说明用文字与适当图标辅助，不只靠色彩。AI建议以灰色胶囊与小星形标记区分，模型/时间保持独立可换行的次级说明。

### Motion

反馈克制、可中断；重排与侧栏使用200ms及`cubic-bezier(.2,.75,.25,1)`，不使用动态模糊。作品切换保持清晰硬切，不加渐变、模糊或透明度过渡。标签移除可使用约420ms、12粒子的轻量消散反馈，减少动态效果时直接移除。

## Do's and Don'ts

- 让用户素材承担主要色彩与视觉注意力，用文字层级和留白组织界面。
- 主要操作用系统强调色，常规工具与素材选择用中性灰。
- 保持作品颜色与比例完整，清晰区分作品本体、容器和工具材质。
- 尊重系统明暗、强调色、减少透明度与减少动态效果设置。
- 不照搬营销页的大标题、巨大章节间距、产品舞台与转换按钮密度。
- 不给每张素材叠玻璃、厚阴影或装饰边框，不用emoji仿造系统按钮。
- 不将网页backdrop-filter、静态截图或坐标终态视为原生光学效果与动画体验的等价证据。
- 不在本文件追加实现计划、会话确认日志、版本结果或验收结论。
