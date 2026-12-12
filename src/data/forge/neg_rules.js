(function(){
  "use strict";
  // 从 neko-workbench v1.2.6 src/core/promptForgeEngine.ts 原样提取
  const NEG_RULES = [
  [['1girl'], ['1boy', 'male']],
  [['1boy'], ['1girl', 'female']],
  [['solo'], ['multiple girls', 'multiple boys', '2girls', '2boys']],
  [['multiple girls', '2girls', '2boys', 'multiple boys'], ['solo']],
  [['day'], ['night']],
  [['night'], ['day']],
  [['indoors'], ['outdoors']],
  [['outdoors'], ['indoors']],
  [['summer'], ['winter']],
  [['winter'], ['summer']],
  [['full body'], ['close-up']],
  [['close-up'], ['full body']],
  [['from above'], ['from below']],
  [['from below'], ['from above']],
  [['looking at viewer'], ['looking away']],
  [['looking away'], ['looking at viewer']],
  [['closed eyes'], ['open eyes']],
  [['open eyes'], ['closed eyes']],
  [['long hair'], ['short hair']],
  [['short hair'], ['long hair']],
  [['open mouth'], ['closed mouth']],
  [['closed mouth'], ['open mouth']],
  [['smile'], ['crying', 'sad']],
  [['standing'], ['sitting', 'lying']],
  [['sitting'], ['standing']],
  [['lying'], ['standing']],
  [['front view'], ['from behind']],
  [['from behind'], ['front view']],
  [['portrait'], ['full body']],
  [['upper body'], ['full body']]
];
  const NEG_HUMAN = [
  'bad anatomy',
  'bad hands',
  'poorly drawn hands',
  'missing fingers',
  'extra fingers',
  'fused fingers',
  'too many fingers',
  'mutated hands',
  'deformed hands',
  'bad feet',
  'extra toes',
  'missing toes',
  'fused toes',
  'bad teeth',
  'poorly drawn face',
  'bad face',
  'deformed face',
  'asymmetric eyes',
  'cross-eyed',
  'bad eyes',
  'extra eyes',
  'missing eyes',
  'extra ears',
  'missing ears',
  'long neck',
  'twisted body',
  'disfigured',
  'floating limbs',
  'disconnected limbs',
  'malformed limbs',
  'missing arms',
  'missing legs',
  'extra arms',
  'extra legs',
  'extra heads',
  'two heads',
  'missing head',
  'wrong anatomy',
  'bad proportions'
];
  const NEG_CORE = [
  'lowres',
  'worst quality',
  'low quality',
  'blurry',
  'jpeg artifacts',
  'bad anatomy',
  'bad hands',
  'missing fingers',
  'extra fingers',
  'mutated hands',
  'poorly drawn face',
  'watermark',
  'signature',
  'logo',
  'username',
  'cropped',
  'out of frame',
  'bad proportions',
  'extra limbs'
];
  const NEG_COMPOSE = [
  'bad composition',
  'bad perspective',
  'multiple views',
  'multiple panels',
  'border',
  'frame',
  'white border',
  'letterboxed',
  'cluttered',
  'messy'
];
  const NEG_TEXT = [
  'text',
  'subtitles',
  'caption',
  'text box',
  'ui',
  'watermark',
  'signature',
  'username',
  'logo',
  'web address',
  'timestamp',
  'dated',
  'patreon'
];
  const NEG_LIGHT = [
  'overexposed',
  'underexposed',
  'harsh lighting',
  'harsh shadow',
  'bad shadow',
  'bloom',
  'vignetting',
  'lens flare'
];
  const NEG_QUALITY = [
  'lowres',
  'worst quality',
  'low quality',
  'less detailed',
  'unfinished',
  'sketch',
  'rough sketch',
  'washed out',
  'oversaturated',
  'undersaturated',
  'noise',
  'grain',
  'pixelated',
  'compression artifacts',
  'chromatic aberration',
  'motion blur',
  'smudged',
  'low contrast'
];
  const STYLE_GUARDS = [
  {
    when: /watercolor|gouache|ink wash|sumi-e|painterly|visible brushstrokes|paper texture|storybook|picture book/i,
    drop: [
      'grain',
      'noise',
      'smudged',
      'less detailed',
      'low contrast',
      'washed out',
      'pixelated',
      'compression artifacts',
      'sketch',
      'rough sketch',
      'unfinished',
      'aliasing',
      'blurry'
    ]
  },
  {
    when: /pixel art|pixelated|8-bit|16-bit|retro game|voxel/i,
    drop: ['pixelated', 'aliasing', 'noise', 'grain', 'compression artifacts', 'motion blur']
  },
  {
    when: /sketch|rough sketch|lineart|clean lineart|monochrome|sumi-e/i,
    drop: ['sketch', 'rough sketch', 'unfinished', 'less detailed', 'low contrast', 'washed out', 'smudged']
  },
  {
    when: /film|vintage|retro|analog|35mm|polaroid|disposable camera|film grain/i,
    drop: [
      'grain',
      'noise',
      'chromatic aberration',
      'vignetting',
      'lens flare',
      'motion blur',
      'compression artifacts',
      'jpeg artifacts'
    ]
  },
  {
    when: /flat color|flat design|minimalist|vector art|graphic design|print design/i,
    drop: ['flat color', 'less detailed', 'low contrast', 'washed out', 'noise', 'grain', 'smudged', 'oversaturated']
  },
  {
    when: /high contrast|vivid colors|saturated|neon|glowing/i,
    drop: ['oversaturated', 'low contrast', 'washed out', 'undersaturated', 'desaturated']
  },
  {
    when: /3d|octane|blender|render|cgi|claymation/i,
    drop: ['cluttered', 'messy', 'noise', 'grain']
  },
  {
    when: /cyberpunk|science fiction|steampunk|post-apocalyptic/i,
    drop: ['cluttered', 'messy']
  }
];
  const NEG_BY_CAT = {
  base: NEG_HUMAN,
  body: NEG_HUMAN,
  hair: NEG_HUMAN,
  face: NEG_HUMAN,
  expression: ['poorly drawn face', 'bad face', 'deformed face', 'bad eyes', 'asymmetric eyes', 'cross-eyed'],
  pose: NEG_HUMAN,
  props: ['bad hands', 'poorly drawn hands', 'extra fingers', 'missing fingers'],
  environment: ['bad composition', 'bad perspective', 'out of frame', 'cropped'],
  weather: ['bad composition', 'bad perspective'],
  lighting: NEG_LIGHT,
  camera: NEG_COMPOSE,
  composition: NEG_COMPOSE,
  style: NEG_QUALITY,
  text: NEG_TEXT,
  clothing: ['bad hands'],
  accessory: ['bad hands'],
  monster: ['bad anatomy', 'wrong anatomy', 'alien anatomy', 'body horror'],
  moss: ['bad anatomy', 'bad hands', 'poorly drawn face']
};
  const NEG_EXTRA = [
  ...NEG_QUALITY,
  ...NEG_COMPOSE,
  ...NEG_TEXT,
  ...NEG_LIGHT,
  ...NEG_HUMAN,
  'aliasing',
  'color banding',
  'sharpening artifacts',
  'double image',
  'distorted',
  'scan artifacts'
];

  window.MOSS_FORGE_NEG = {
    NEG_RULES: NEG_RULES,
    NEG_HUMAN: NEG_HUMAN,
    NEG_CORE: NEG_CORE,
    NEG_COMPOSE: NEG_COMPOSE,
    NEG_TEXT: NEG_TEXT,
    NEG_LIGHT: NEG_LIGHT,
    NEG_QUALITY: NEG_QUALITY,
    STYLE_GUARDS: STYLE_GUARDS,
    NEG_BY_CAT: NEG_BY_CAT,
    NEG_EXTRA: NEG_EXTRA
  };
})();
