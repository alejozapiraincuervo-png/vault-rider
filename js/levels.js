/* Vault Rider - terrain generation and level data.
 * Each level is a list of [length, slope] segments. Height is built by
 * integrating the slope, easing smoothly from one segment's slope to the next.
 */
(function (global) {
  'use strict';

  var STEP = 4;

  var LEVELS = [
    {
      name: 'Rookie Run',
      segments: [
        [260, 0], [280, -0.30], [240, 0.38], [260, -0.28], [280, 0.32],
        [200, -0.52], [110, 0.72], [180, 0.10], [260, -0.36], [220, 0.42],
        [240, -0.30], [260, 0.34], [220, -0.48], [130, 0.62], [160, 0.05],
        [320, 0]
      ]
    },
    {
      name: 'Dust Bowl',
      segments: [
        [260, 0], [220, -0.42], [200, 0.48], [220, -0.36], [260, 0.40],
        [180, -0.60], [100, 0.88], [150, 0.15], [250, -0.48], [110, 0.85],
        [170, 0.18], [280, -0.44], [220, 0.52], [200, -0.38], [240, 0.36],
        [180, -0.60], [110, 0.82], [160, 0.10], [240, -0.32], [220, 0.40],
        [360, 0]
      ]
    },
    {
      name: 'Canyon Dash',
      segments: [
        [240, 0], [200, -0.50], [160, 0.55], [200, -0.40], [220, 0.45],
        [160, -0.68], [95, 1.05], [150, 0.25], [220, -0.55], [95, 0.95],
        [170, 0.22], [240, -0.50], [190, 0.60], [170, -0.45], [210, 0.40],
        [150, -0.68], [95, 0.95], [150, 0.15], [220, -0.38], [200, 0.46],
        [150, -0.50], [120, 0.70], [180, 0.10], [360, 0]
      ]
    },
    {
      name: 'Ridge Runner',
      segments: [
        [240, 0], [180, -0.55], [150, 0.60], [190, -0.45], [200, 0.50],
        [150, -0.70], [90, 1.00], [140, 0.25], [220, -0.60], [260, 0.35],
        [160, -0.65], [95, 1.02], [150, 0.20], [200, -0.50], [180, 0.55],
        [200, -0.42], [190, 0.50], [160, -0.62], [90, 0.90], [140, 0.20],
        [230, -0.45], [200, 0.52], [180, -0.50], [100, 0.72], [180, 0.12],
        [380, 0]
      ]
    },
    {
      name: 'Vault Master',
      segments: [
        [240, 0], [180, -0.58], [140, 0.65], [180, -0.50], [200, 0.52],
        [160, -0.72], [85, 1.08], [145, 0.28], [200, -0.60], [90, 1.00],
        [160, 0.25], [230, -0.55], [180, 0.60], [170, -0.50], [210, 0.45],
        [150, -0.70], [90, 1.02], [140, 0.25], [200, -0.50], [180, 0.58],
        [190, -0.45], [180, 0.52], [150, -0.68], [90, 0.95], [140, 0.20],
        [220, -0.42], [190, 0.50], [180, -0.55], [95, 0.80], [180, 0.15],
        [420, 0]
      ]
    }
  ];

  function smooth(t) {
    return t * t * (3 - 2 * t);
  }

  function createTerrain(level) {
    var segs = level.segments;
    var heights = [0];
    var y = 0;
    var slope = 0;

    for (var si = 0; si < segs.length; si++) {
      var len = segs[si][0];
      var target = segs[si][1];
      var n = Math.max(1, Math.round(len / STEP));
      var dx = len / n;
      var start = slope;
      for (var k = 1; k <= n; k++) {
        var t = k / n;
        slope = start + (target - start) * smooth(t);
        y += slope * dx;
        heights.push(y);
      }
      slope = target;
    }

    var count = heights.length;
    var arr = new Float32Array(heights);
    var maxX = (count - 1) * STEP;

    function heightAt(px) {
      if (px <= 0) return arr[0];
      if (px >= maxX) return arr[count - 1];
      var f = px / STEP;
      var i = f | 0;
      return arr[i] + (arr[i + 1] - arr[i]) * (f - i);
    }

    function slopeAt(px) {
      if (px <= 0 || px >= maxX - STEP) return 0;
      var i = (px / STEP) | 0;
      return (arr[i + 1] - arr[i]) / STEP;
    }

    return {
      heights: arr,
      step: STEP,
      maxX: maxX,
      finishX: maxX - 250,
      heightAt: heightAt,
      slopeAt: slopeAt
    };
  }

  var api = { LEVELS: LEVELS, createTerrain: createTerrain };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.VaultLevels = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
