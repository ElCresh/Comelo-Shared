/// Comelo design system: tokens, packaging shapes, textures and fonts.
library;

export 'src/shadow_spec.dart';
export 'src/tokens.g.dart';

/// Paths of the assets bundled with this package.
abstract final class ComeloAssets {
  /// Names of the packaging shapes, one SVG each.
  static const shapeNames = [
    'jar',
    'bottle',
    'can',
    'box',
    'carton',
    'bag',
    'tray',
    'egg-carton',
    'generic',
  ];

  /// Package to pass as `package:` when using the bundled font families.
  static const fontPackage = 'comelo_design';

  /// Asset path of the packaging shape [name] (see [shapeNames]).
  static String shape(String name) => 'packages/comelo_design/assets/shapes/$name.svg';

  /// Asset path of the texture [name].
  static String texture(String name) => 'packages/comelo_design/assets/textures/$name.webp';
}
