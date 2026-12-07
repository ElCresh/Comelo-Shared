import 'dart:ui';

import 'package:comelo_design/comelo_design.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('shape names match the label rects', () {
    expect(ComeloAssets.shapeNames.toSet(), ComeloShapeLabels.rects.keys.toSet());
    expect(ComeloAssets.shapeNames.length, ComeloShapeLabels.rects.length);
  });

  test('every label rect lies inside the 64x80 viewBox', () {
    const box = Rect.fromLTWH(0, 0, 64, 80);
    for (final entry in ComeloShapeLabels.rects.entries) {
      final r = entry.value;
      expect(box.contains(r.topLeft) && r.right <= box.right && r.bottom <= box.bottom,
          isTrue, reason: entry.key);
    }
  });

  test('asset paths point inside the package', () {
    expect(ComeloAssets.shape('jar'), 'packages/comelo_design/assets/shapes/jar.svg');
    expect(ComeloAssets.texture('paper'), 'packages/comelo_design/assets/textures/paper.webp');
    expect(ComeloAssets.fontPackage, 'comelo_design');
  });
}
