import 'dart:ui';

import 'package:entro_design/entro_design.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('shape names match the label rects', () {
    expect(EntroAssets.shapeNames.toSet(), EntroShapeLabels.rects.keys.toSet());
    expect(EntroAssets.shapeNames.length, EntroShapeLabels.rects.length);
  });

  test('every label rect lies inside the 64x80 viewBox', () {
    const box = Rect.fromLTWH(0, 0, 64, 80);
    for (final entry in EntroShapeLabels.rects.entries) {
      final r = entry.value;
      expect(box.contains(r.topLeft) && r.right <= box.right && r.bottom <= box.bottom,
          isTrue, reason: entry.key);
    }
  });

  test('asset paths point inside the package', () {
    expect(EntroAssets.shape('jar'), 'packages/entro_design/assets/shapes/jar.svg');
    expect(EntroAssets.texture('paper'), 'packages/entro_design/assets/textures/paper.webp');
    expect(EntroAssets.fontPackage, 'entro_design');
  });
}
