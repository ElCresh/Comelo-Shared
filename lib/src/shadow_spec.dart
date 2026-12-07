import 'package:flutter/painting.dart';

/// A shadow described by design tokens. Inset shadows are not supported
/// natively by Flutter, so widgets must paint them themselves.
class ComeloShadowSpec {
  const ComeloShadowSpec({
    required this.x,
    required this.y,
    required this.blur,
    required this.color,
    required this.inset,
  });

  final double x;
  final double y;
  final double blur;
  final Color color;
  final bool inset;

  BoxShadow toBoxShadow() {
    if (inset) {
      throw StateError('Inset shadows have no BoxShadow equivalent; paint them in the widget.');
    }
    return BoxShadow(color: color, offset: Offset(x, y), blurRadius: blur);
  }
}
