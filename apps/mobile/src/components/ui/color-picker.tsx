import { LinearGradient as ExpoLinearGradient } from 'expo-linear-gradient';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { Text as BnaText } from '@/components/ui/text';
import { useColor } from '@/hooks/useColor';
import { BORDER_RADIUS, CORNERS, FONT_SIZE, HEIGHT } from '@/theme/globals';

const PICKER_SIZE = 250;
const KNOB_SIZE = 30;
const HUE_BAR_HEIGHT = 32;
const HUE_KNOB_SIZE = 18;

// Color utility functions
const hsvToRgb = (h: number, s: number, v: number) => {
  'worklet';
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0,
    g = 0,
    b = 0;

  if (0 <= h && h < 60) {
    r = c;
    g = x;
    b = 0;
  } else if (60 <= h && h < 120) {
    r = x;
    g = c;
    b = 0;
  } else if (120 <= h && h < 180) {
    r = 0;
    g = c;
    b = x;
  } else if (180 <= h && h < 240) {
    r = 0;
    g = x;
    b = c;
  } else if (240 <= h && h < 300) {
    r = x;
    g = 0;
    b = c;
  } else if (300 <= h && h < 360) {
    r = c;
    g = 0;
    b = x;
  }

  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
};

const rgbToHex = (r: number, g: number, b: number) => {
  return `#${r.toString(16).padStart(2, '0')}${g
    .toString(16)
    .padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
};

const hexToRgb = (hex: string) => {
  let normalized = hex.replace('#', '');
  if (normalized.length === 3) {
    normalized = normalized
      .split('')
      .map((c) => c + c)
      .join('');
  } else if (normalized.length === 8) {
    // Drop the alpha channel — this picker has no alpha concept downstream.
    normalized = normalized.slice(0, 6);
  }
  const result = /^([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(normalized);
  return result
    ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16),
      }
    : { r: 0, g: 0, b: 0 };
};

const isValidHex = (hex: string) =>
  /^#?([a-f\d]{3}|[a-f\d]{6}|[a-f\d]{8})$/i.test(hex);

const rgbToHsv = (r: number, g: number, b: number) => {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === r) {
      h = ((g - b) / delta) % 6;
    } else if (max === g) {
      h = (b - r) / delta + 2;
    } else {
      h = (r - g) / delta + 4;
    }
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : delta / max;
  const v = max;
  return { h, s, v };
};

interface ColorSwatchProps {
  color: string;
  size?: number;
  style?: ViewStyle;
  onPress?: () => void;
  accessibilityLabel?: string;
}

export const ColorSwatch: React.FC<ColorSwatchProps> = ({
  color,
  size = 32,
  style,
  onPress,
  accessibilityLabel,
}) => {
  const borderColor = useColor('border');

  return (
    <TouchableOpacity
      onPress={onPress}
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
          borderWidth: 2,
          borderColor,
        },
        style,
      ]}
      activeOpacity={onPress ? 0.8 : 1}
      accessibilityRole={onPress ? 'button' : 'image'}
      accessibilityLabel={accessibilityLabel ?? `Color swatch ${color}`}
    />
  );
};

interface ColorPickerPanelProps {
  value?: string;
  onColorChange?: (color: string) => void;
  style?: ViewStyle;
}

/**
 * 完整的取色面板（色相条 + 饱和度/亮度 + 实时预览）。
 * 不包含确认按钮，当前色通过 onColorChange 实时上报，由调用方决定何时应用。
 */
export const ColorPickerPanel: React.FC<ColorPickerPanelProps> = ({
  value = '#ff0000',
  onColorChange,
  style,
}) => {
  // Initialize HSV values from the current color
  const rgb = hexToRgb(value);
  const initialHsv = rgbToHsv(rgb.r, rgb.g, rgb.b);

  const hue = useSharedValue(initialHsv.h);
  const saturation = useSharedValue(initialHsv.s);
  const brightness = useSharedValue(initialHsv.v);
  const lastSync = useSharedValue(-999);

  const emitColor = useCallback(
    (h: number, s: number, v: number) => {
      const hex = rgbToHex(hsvToRgb(h, s, v).r, hsvToRgb(h, s, v).g, hsvToRgb(h, s, v).b);
      onColorChange?.(hex);
    },
    [onColorChange]
  );

  // 拖动过程中按节流同步到 JS（主题色实时生效），结束强制同步一次。
  const maybeEmit = (h: number, s: number, v: number) => {
    'worklet';
    const now = performance.now();
    if (now - lastSync.value > 80) {
      lastSync.value = now;
      runOnJS(emitColor)(h, s, v);
    }
  };

  const syncHue = (eventX: number) => {
    'worklet';
    const newX = Math.max(
      0,
      Math.min(PICKER_SIZE - HUE_KNOB_SIZE, eventX - HUE_KNOB_SIZE / 2)
    );
    hue.value = (newX / (PICKER_SIZE - HUE_KNOB_SIZE)) * 360;
  };

  const hueGesture = Gesture.Pan()
    .activeOffsetX(6)
    .onBegin((event) => {
      // 落点即选：手指按下处就是新的色相起点。
      syncHue(event.x);
      maybeEmit(hue.value, saturation.value, brightness.value);
    })
    .onUpdate((event) => {
      syncHue(event.x);
      maybeEmit(hue.value, saturation.value, brightness.value);
    })
    .onEnd(() => {
      runOnJS(emitColor)(hue.value, saturation.value, brightness.value);
    });

  const pickerGesture = Gesture.Pan()
    .activeOffsetX(6)
    .activeOffsetY(6)
    .onBegin((event) => {
      const newX = Math.max(0, Math.min(PICKER_SIZE - KNOB_SIZE, event.x - KNOB_SIZE / 2));
      const newY = Math.max(0, Math.min(PICKER_SIZE - KNOB_SIZE, event.y - KNOB_SIZE / 2));
      saturation.value = newX / (PICKER_SIZE - KNOB_SIZE);
      brightness.value = 1 - newY / (PICKER_SIZE - KNOB_SIZE);
      maybeEmit(hue.value, saturation.value, brightness.value);
    })
    .onUpdate((event) => {
      const newX = Math.max(
        0,
        Math.min(PICKER_SIZE - KNOB_SIZE, event.x - KNOB_SIZE / 2)
      );
      const newY = Math.max(
        0,
        Math.min(PICKER_SIZE - KNOB_SIZE, event.y - KNOB_SIZE / 2)
      );

      saturation.value = newX / (PICKER_SIZE - KNOB_SIZE);
      brightness.value = 1 - newY / (PICKER_SIZE - KNOB_SIZE);
      maybeEmit(hue.value, saturation.value, brightness.value);
    })
    .onEnd(() => {
      runOnJS(emitColor)(hue.value, saturation.value, brightness.value);
    });

  const hueKnobStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (hue.value / 360) * (PICKER_SIZE - HUE_KNOB_SIZE) }],
  }));

  const pickerKnobStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: saturation.value * (PICKER_SIZE - KNOB_SIZE) },
      { translateY: (1 - brightness.value) * (PICKER_SIZE - KNOB_SIZE) },
    ],
  }));

  // 方块底色实时跟随色相（纯色由 hue 驱动，UI 线程计算）。
  const hueBaseStyle = useAnimatedStyle(() => {
    const rgb = hsvToRgb(hue.value, 1, 1);
    return {
      backgroundColor: `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`,
    };
  });

  return (
    <View style={style}>
      <View style={styles.content}>
        {/* 饱和度/亮度面板 */}
        <View style={styles.pickerContainer}>
          <GestureDetector gesture={pickerGesture}>
            <View style={{ width: PICKER_SIZE, height: PICKER_SIZE }}>
              {/* Base color layer（跟随色相实时变色） */}
              <Animated.View style={[styles.colorBase, hueBaseStyle]} />

              {/* Saturation gradient (white to transparent, left to right) */}
              <ExpoLinearGradient
                colors={['rgba(255,255,255,1)', 'rgba(255,255,255,0)']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.gradientLayer}
              />

              {/* Brightness gradient (transparent to black, top to bottom) */}
              <ExpoLinearGradient
                colors={['rgba(0,0,0,0)', 'rgba(0,0,0,1)']}
                start={{ x: 0, y: 0 }}
                end={{ x: 0, y: 1 }}
                style={styles.gradientLayer}
              />

              <Animated.View style={[styles.pickerKnob, pickerKnobStyle]} />
            </View>
          </GestureDetector>
        </View>

        {/* Hue Bar */}
        <View style={styles.hueContainer}>
          <GestureDetector gesture={hueGesture}>
            <Animated.View>
              <Svg width={PICKER_SIZE} height={HUE_BAR_HEIGHT}>
                <Defs>
                  <LinearGradient
                    id='hue'
                    x1='0%'
                    y1='0%'
                    x2='100%'
                    y2='0%'
                  >
                    <Stop offset='0%' stopColor='#ff0000' />
                    <Stop offset='16.66%' stopColor='#ffff00' />
                    <Stop offset='33.33%' stopColor='#00ff00' />
                    <Stop offset='50%' stopColor='#00ffff' />
                    <Stop offset='66.66%' stopColor='#0000ff' />
                    <Stop offset='83.33%' stopColor='#ff00ff' />
                    <Stop offset='100%' stopColor='#ff0000' />
                  </LinearGradient>
                </Defs>
                <Rect
                  width={PICKER_SIZE}
                  height={HUE_BAR_HEIGHT}
                  fill='url(#hue)'
                  rx={8}
                />
              </Svg>

              <Animated.View style={[styles.hueKnob, hueKnobStyle]} />
            </Animated.View>
          </GestureDetector>
        </View>
      </View>
    </View>
  );
};

interface ColorPickerProps {
  value?: string;
  onColorChange?: (color: string) => void;
  onColorSelect?: (color: string) => void;
  swatchSize?: number;
  disabled?: boolean;
  style?: ViewStyle;
}

export const ColorPicker: React.FC<ColorPickerProps> = ({
  value = '#ff0000',
  onColorChange,
  onColorSelect,
  swatchSize = HEIGHT,
  disabled = false,
  style,
}) => {
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [picked, setPicked] = useState(value);
  const card = useColor('card');

  return (
    <View style={style}>
      <ColorSwatch
        color={value}
        size={swatchSize}
        onPress={disabled ? undefined : () => setIsModalVisible(true)}
        accessibilityLabel={`Selected color ${value}. Opens color picker.`}
      />

      <Modal
        visible={isModalVisible}
        animationType='slide'
        presentationStyle='pageSheet'
        onRequestClose={() => setIsModalVisible(false)}
      >
        <GestureHandlerRootView style={{ flex: 1 }}>
          <View style={[styles.modalContainer, { backgroundColor: card }]}>
            <View style={styles.header}>
              <TouchableOpacity
                onPress={() => {
                  setPicked(value);
                  setIsModalVisible(false);
                }}
              >
                <Text>取消</Text>
              </TouchableOpacity>
              <BnaText variant='title'>选择颜色</BnaText>
              <TouchableOpacity
                onPress={() => {
                  onColorSelect?.(picked);
                  setIsModalVisible(false);
                }}
              >
                <Text>完成</Text>
              </TouchableOpacity>
            </View>

            <View style={{ flex: 1, padding: 20 }}>
              <ColorPickerPanel
                value={picked}
                onColorChange={setPicked}
              />
            </View>
          </View>
        </GestureHandlerRootView>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  content: {
    flex: 1,
    alignItems: 'center',
  },
  pickerContainer: {
    marginTop: 10,
    marginBottom: 20,
    borderRadius: 8,
    overflow: 'hidden',
  },
  colorBase: {
    position: 'absolute',
    width: PICKER_SIZE,
    height: PICKER_SIZE,
    borderRadius: 8,
  },
  gradientLayer: {
    position: 'absolute',
    width: PICKER_SIZE,
    height: PICKER_SIZE,
    borderRadius: 8,
  },
  pickerKnob: {
    position: 'absolute',
    width: KNOB_SIZE,
    height: KNOB_SIZE,
    borderRadius: CORNERS,
    backgroundColor: 'white',
    borderWidth: 1,
    borderColor: '#000',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 5,
  },
  hueContainer: {
    borderRadius: 8,
  },
  hueKnob: {
    position: 'absolute',
    top: (HUE_BAR_HEIGHT - HUE_KNOB_SIZE) / 2,
    width: HUE_KNOB_SIZE,
    height: HUE_KNOB_SIZE,
    borderRadius: CORNERS,
    backgroundColor: 'white',
    borderWidth: 2,
    borderColor: '#000',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 5,
  },
});
