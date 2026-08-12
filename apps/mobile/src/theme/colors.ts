const lightColors = {
  // Base colors
  background: '#fbfaff',
  foreground: '#17132d',

  // Card colors
  card: '#ffffff',
  cardForeground: '#17132d',

  // Popover colors
  popover: '#ffffff',
  popoverForeground: '#17132d',

  // Primary colors
  primary: '#5630dc',
  primaryForeground: '#ffffff',

  // Secondary colors
  secondary: '#f0ebff',
  secondaryForeground: '#5630dc',

  // Muted colors
  muted: 'rgba(63, 43, 143, 0.13)',
  mutedForeground: '#736f8a',

  // Accent colors
  accent: '#5630dc',
  accentForeground: '#ffffff',

  // Destructive colors
  destructive: '#b42363',
  destructiveForeground: '#ffffff',

  // Border and input
  border: 'rgba(63, 43, 143, 0.13)',
  input: 'rgba(63, 43, 143, 0.13)',
  ring: '#5630dc',

  // Text colors
  text: '#17132d',
  textMuted: '#736f8a',

  // Legacy support for existing components
  tint: '#5630dc',
  icon: '#736f8a',
  tabIconDefault: '#736f8a',
  tabIconSelected: '#5630dc',

  // Default buttons, links, Send button, selected tabs
  blue: '#5630dc',

  // Success states, FaceTime buttons, completed tasks
  green: '#34C759',

  // Delete buttons, error states, critical alerts
  red: '#FF3B30',

  // VoiceOver highlights, warning states
  orange: '#FF9500',

  // Notes app accent, Reminders highlights
  yellow: '#FFCC00',

  // Pink accent color for various UI elements
  pink: '#FF2D92',

  // Purple accent for creative apps and features
  purple: '#AF52DE',

  // Teal accent for communication features
  teal: '#5AC8FA',

  // Indigo accent for system features
  indigo: '#5856D6',

  // Semantic states
  success: '#22c55e',
  successForeground: '#ffffff',
  warning: '#f59e0b',
  warningForeground: '#ffffff',
  info: '#3b82f6',
  infoForeground: '#ffffff',
  error: '#ef4444',
  errorForeground: '#ffffff',
};

const darkColors = {
  // Base colors
  background: '#121020',
  foreground: '#f7f5ff',

  // Card colors
  card: '#1e1a33',
  cardForeground: '#f7f5ff',

  // Popover colors
  popover: '#1e1a33',
  popoverForeground: '#f7f5ff',

  // Primary colors
  primary: '#a78bfa',
  primaryForeground: '#17132d',

  // Secondary colors
  secondary: '#2b2449',
  secondaryForeground: '#a78bfa',

  // Muted colors
  muted: '#383151',
  mutedForeground: '#aaa4c1',

  // Accent colors
  accent: '#a78bfa',
  accentForeground: '#17132d',

  // Destructive colors
  destructive: '#fb84ae',
  destructiveForeground: '#17132d',

  // Border and input
  border: '#383151',
  input: '#383151',
  ring: '#a78bfa',

  // Text colors
  text: '#f7f5ff',
  textMuted: '#aaa4c1',

  // Legacy support for existing components
  tint: '#a78bfa',
  icon: '#aaa4c1',
  tabIconDefault: '#aaa4c1',
  tabIconSelected: '#a78bfa',

  // Default buttons, links, Send button, selected tabs
  blue: '#a78bfa',

  // Success states, FaceTime buttons, completed tasks
  green: '#30D158',

  // Delete buttons, error states, critical alerts
  red: '#FF453A',

  // VoiceOver highlights, warning states
  orange: '#FF9F0A',

  // Notes app accent, Reminders highlights
  yellow: '#FFD60A',

  // Pink accent color for various UI elements
  pink: '#FF375F',

  // Purple accent for creative apps and features
  purple: '#BF5AF2',

  // Teal accent for communication features
  teal: '#64D2FF',

  // Indigo accent for system features
  indigo: '#5E5CE6',

  // Semantic states
  success: '#16a34a',
  successForeground: '#ffffff',
  warning: '#d97706',
  warningForeground: '#ffffff',
  info: '#2563eb',
  infoForeground: '#ffffff',
  error: '#dc2626',
  errorForeground: '#ffffff',
};

export const Colors = {
  light: lightColors,
  dark: darkColors,
};

// Export individual color schemes for easier access
export { darkColors, lightColors };

// Utility type for color keys
export type ColorKeys = keyof typeof lightColors;

// Helper function to get color with opacity (useful for React Native)
export const withOpacity = (color: string, opacity: number) => {
  // Handle rgba colors
  if (color.startsWith('rgba')) {
    return color;
  }

  // Handle hex colors
  if (color.startsWith('#')) {
    const hex = color.replace('#', '');
    const r = parseInt(hex.substr(0, 2), 16);
    const g = parseInt(hex.substr(2, 2), 16);
    const b = parseInt(hex.substr(4, 2), 16);
    return `rgba(${r}, ${g}, ${b}, ${opacity})`;
  }

  return color;
};
