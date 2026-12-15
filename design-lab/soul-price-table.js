// 由 scripts/.price-snapshot.test.ts 生成 —— 外观售价的对照快照，不是数据源。
// 数据源是 src/features/progress/soul-unlocks.ts 的 SOUL_PRICE_RULES（工坊可改那个）。
// 这里的 motions/heavy/tier 标记是"这个商品命中哪几档"，让工坊能按新规则重算售价。
// 材质清单变化后重新生成：npx vitest run scripts/.price-snapshot.test.ts
window.SOUL_PRICE_TABLE = {
  "rules": {
    "boardBase": 500,
    "stoneBase": 500,
    "motionBonus": 0,
    "heavyBonus": 0,
    "newMaterialBonus": 0,
    "themePlain": 500,
    "themeMid": 700,
    "themeHeavy": 700
  },
  "stats": {
    "count": 82,
    "totalCost": 44600,
    "cheapest": 500,
    "priciest": 700
  },
  "unlocks": [
    {
      "id": "action-reset-duel-rating",
      "kind": "action",
      "title": "重置人机等级分",
      "cost": 300,
      "consumable": true
    },
    {
      "id": "action-vcf-start-1",
      "kind": "action",
      "title": "VCF 起始等级 · 1 级",
      "cost": 500,
      "consumable": true
    },
    {
      "id": "action-vcf-start-3",
      "kind": "action",
      "title": "VCF 起始等级 · 3 级",
      "cost": 700,
      "consumable": true
    },
    {
      "id": "action-vcf-start-6",
      "kind": "action",
      "title": "VCF 起始等级 · 6 级",
      "cost": 1000,
      "consumable": true
    },
    {
      "id": "action-vcf-start-9",
      "kind": "action",
      "title": "VCF 起始等级 · 9 级",
      "cost": 1300,
      "consumable": true
    },
    {
      "id": "action-vcf-start-12",
      "kind": "action",
      "title": "VCF 起始等级 · 12 级",
      "cost": 1600,
      "consumable": true
    },
    {
      "id": "theme-eye",
      "kind": "theme",
      "title": "护眼",
      "cost": 500,
      "consumable": false,
      "tier": "plain"
    },
    {
      "id": "theme-mono",
      "kind": "theme",
      "title": "黑白极简",
      "cost": 500,
      "consumable": false,
      "tier": "plain"
    },
    {
      "id": "theme-rain",
      "kind": "theme",
      "title": "雨幕",
      "cost": 700,
      "consumable": false,
      "tier": "mid"
    },
    {
      "id": "theme-bamboo",
      "kind": "theme",
      "title": "水墨竹林",
      "cost": 700,
      "consumable": false,
      "tier": "mid"
    },
    {
      "id": "theme-snow",
      "kind": "theme",
      "title": "雪落",
      "cost": 700,
      "consumable": false,
      "tier": "mid"
    },
    {
      "id": "theme-porcelain",
      "kind": "theme",
      "title": "青花瓷影",
      "cost": 700,
      "consumable": false,
      "tier": "mid"
    },
    {
      "id": "theme-plum",
      "kind": "theme",
      "title": "梅枝映雪",
      "cost": 700,
      "consumable": false,
      "tier": "mid"
    },
    {
      "id": "theme-jiangnan",
      "kind": "theme",
      "title": "夜雨江南",
      "cost": 700,
      "consumable": false,
      "tier": "heavy"
    },
    {
      "id": "theme-firefly",
      "kind": "theme",
      "title": "萤火森林",
      "cost": 700,
      "consumable": false,
      "tier": "heavy"
    },
    {
      "id": "theme-rice",
      "kind": "theme",
      "title": "宣纸留白",
      "cost": 700,
      "consumable": false,
      "tier": "mid"
    },
    {
      "id": "theme-pixel",
      "kind": "theme",
      "title": "像素街机",
      "cost": 700,
      "consumable": false,
      "tier": "heavy"
    },
    {
      "id": "theme-cyber",
      "kind": "theme",
      "title": "霓虹赛博",
      "cost": 700,
      "consumable": false,
      "tier": "heavy"
    },
    {
      "id": "theme-blackgold",
      "kind": "theme",
      "title": "尊贵黑金",
      "cost": 700,
      "consumable": false,
      "tier": "heavy"
    },
    {
      "id": "theme-pale",
      "kind": "theme",
      "title": "苍白世界",
      "cost": 700,
      "consumable": false,
      "tier": "mid"
    },
    {
      "id": "theme-kawaii",
      "kind": "theme",
      "title": "卡哇伊",
      "cost": 700,
      "consumable": false,
      "tier": "heavy"
    },
    {
      "id": "theme-aurora",
      "kind": "theme",
      "title": "极光",
      "cost": 700,
      "consumable": false,
      "tier": "heavy"
    },
    {
      "id": "theme-deepsea",
      "kind": "theme",
      "title": "深海幽蓝",
      "cost": 700,
      "consumable": false,
      "tier": "heavy"
    },
    {
      "id": "theme-baroque",
      "kind": "theme",
      "title": "巴洛克",
      "cost": 700,
      "consumable": false,
      "tier": "heavy"
    },
    {
      "id": "theme-pelican",
      "kind": "theme",
      "title": "黄昏骑行",
      "cost": 700,
      "consumable": false,
      "tier": "mid"
    },
    {
      "id": "theme-dunhuang",
      "kind": "theme",
      "title": "飞天敦煌",
      "cost": 700,
      "consumable": false,
      "tier": "plain"
    },
    {
      "id": "theme-soul",
      "kind": "theme",
      "title": "棋魂",
      "cost": 500,
      "consumable": false,
      "tier": "plain"
    },
    {
      "id": "board-app-amberboard",
      "kind": "board",
      "title": "琥珀木盘",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "board-pencil-forest",
      "kind": "board",
      "title": "彩铅 · 森林厚涂",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-pencil-berry",
      "kind": "board",
      "title": "彩铅 · 甜点奶油",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-blue-midnight",
      "kind": "board",
      "title": "蓝调 · 午夜天幕",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-blue-enamel",
      "kind": "board",
      "title": "蓝调 · 珐琅青花",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": true
    },
    {
      "id": "board-verdant-pine",
      "kind": "board",
      "title": "松针 · 阴天柔光",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-ripple-onsen",
      "kind": "board",
      "title": "水波 · 温泉水汽",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-gu-xuanzhi",
      "kind": "board",
      "title": "古风 · 陈年宣纸墨竹",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-gu-meihua",
      "kind": "board",
      "title": "古风 · 梅花词笺",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-tx-zhusha",
      "kind": "board",
      "title": "铁线白描 · 朱砂线",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-hard-08",
      "kind": "board",
      "title": "逐帧硬线 · 纯黑",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-indie-hyperlight-dusk",
      "kind": "board",
      "title": "霓虹遗迹 · 暮霞",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-indie-monument-ink",
      "kind": "board",
      "title": "等距迷失 · 墨砚",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-indie-spire-day",
      "kind": "board",
      "title": "纸牌木刻 · 暖日",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-print-woodengrave",
      "kind": "board",
      "title": "版画印刷 · 木口木刻",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-naive-papercut",
      "kind": "board",
      "title": "手工素人 · 窗花剪纸",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-dh-feitian",
      "kind": "board",
      "title": "敦煌 · 飞天飘带",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": true
    },
    {
      "id": "board-soul-inkflame",
      "kind": "board",
      "title": "棋魂 · 黑白水墨",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-bronze",
      "kind": "board",
      "title": "青铜锈绿 · 出土铜镜",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "board-app-jade",
      "kind": "board",
      "title": "玉石",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "board-app-blackgold",
      "kind": "board",
      "title": "尊贵黑金",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": true
    },
    {
      "id": "board-app-pale",
      "kind": "board",
      "title": "苍白世界",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "board-app-kawaii",
      "kind": "board",
      "title": "卡哇伊",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "board-app-aurora",
      "kind": "board",
      "title": "极光",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": true
    },
    {
      "id": "board-app-emerald",
      "kind": "board",
      "title": "翡翠棋盘",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "board-app-whitejade",
      "kind": "board",
      "title": "白玉棋盘",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "board-app-walnut",
      "kind": "board",
      "title": "深胡桃木",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "board-app-circuit",
      "kind": "board",
      "title": "电路棋盘",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "board-app-minimal",
      "kind": "board",
      "title": "极简棋盘",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-app-flatstone",
      "kind": "stone",
      "title": "经典黑白",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-pencil-forest",
      "kind": "stone",
      "title": "彩铅 · 森林厚涂",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "stone-pencil-berry",
      "kind": "stone",
      "title": "彩铅 · 甜点奶油",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "stone-blue-midnight",
      "kind": "stone",
      "title": "蓝调 · 午夜天幕",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "stone-blue-enamel",
      "kind": "stone",
      "title": "蓝调 · 珐琅青花",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "stone-verdant-pine",
      "kind": "stone",
      "title": "松针 · 阴天柔光",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "stone-ripple-onsen",
      "kind": "stone",
      "title": "水波 · 温泉水汽",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "stone-gu-xuanzhi",
      "kind": "stone",
      "title": "古风 · 陈年宣纸墨竹",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "stone-hard-08",
      "kind": "stone",
      "title": "逐帧硬线 · 纯黑",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-indie-hyperlight-dusk",
      "kind": "stone",
      "title": "霓虹遗迹 · 暮霞",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-indie-monument-ink",
      "kind": "stone",
      "title": "等距迷失 · 墨砚",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-indie-spire-day",
      "kind": "stone",
      "title": "纸牌木刻 · 暖日",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-naive-papercut",
      "kind": "stone",
      "title": "手工素人 · 窗花剪纸",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-dh-feitian",
      "kind": "stone",
      "title": "敦煌 · 飞天飘带",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-soul-inkflame",
      "kind": "stone",
      "title": "棋魂 · 黑白水墨",
      "cost": 500,
      "consumable": false,
      "motions": true,
      "newMotion": true,
      "heavy": false
    },
    {
      "id": "stone-bronze",
      "kind": "stone",
      "title": "青铜锈绿 · 出土铜镜",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-app-jade",
      "kind": "stone",
      "title": "玉石",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-app-notebook",
      "kind": "stone",
      "title": "练习本子",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-app-porcelain",
      "kind": "stone",
      "title": "青花瓷子",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-app-blackgold",
      "kind": "stone",
      "title": "尊贵黑金",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": true
    },
    {
      "id": "stone-app-pale",
      "kind": "stone",
      "title": "苍白世界",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-app-kawaii",
      "kind": "stone",
      "title": "卡哇伊",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-app-aurora",
      "kind": "stone",
      "title": "极光",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": true
    },
    {
      "id": "stone-app-yun",
      "kind": "stone",
      "title": "云子棋子",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-app-ink",
      "kind": "stone",
      "title": "墨蓝棋子",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-app-mono",
      "kind": "stone",
      "title": "黑白极简",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-app-snow",
      "kind": "stone",
      "title": "雪晶棋子",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-app-terminal",
      "kind": "stone",
      "title": "终端字符棋子",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-app-diamond",
      "kind": "stone",
      "title": "钻石棋子",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": true
    },
    {
      "id": "stone-app-golddiamond",
      "kind": "stone",
      "title": "黑钻白金棋子",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-ns-lacquer",
      "kind": "stone",
      "title": "大漆",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    },
    {
      "id": "stone-dh-lianzhu",
      "kind": "stone",
      "title": "敦煌候选 · 联珠莲瓣",
      "cost": 500,
      "consumable": false,
      "motions": false,
      "newMotion": false,
      "heavy": false
    }
  ],
  "items": [
    {
      "id": "extra-time",
      "name": "加时卡",
      "cost": 15,
      "amount": 30,
      "unit": "秒"
    },
    {
      "id": "hint",
      "name": "提示卡",
      "cost": 40,
      "amount": 1,
      "unit": "手"
    },
    {
      "id": "undo",
      "name": "悔棋卡",
      "cost": 25,
      "amount": 1,
      "unit": "手"
    }
  ]
};
