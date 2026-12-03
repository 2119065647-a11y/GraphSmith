/** 画布用的深色 Mermaid 主题（ink 风格：纯黑底 + 浅色描边） */
export const INK_THEME = {
  darkMode: true,
  background: '#000000',
  fontFamily: '"Inter Variable", "Inter", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", ui-sans-serif, system-ui, sans-serif',
  fontSize: '14px',
  primaryColor: '#111111',
  primaryTextColor: '#ededed',
  primaryBorderColor: '#3f3f3f',
  secondaryColor: '#1a1a1a',
  secondaryBorderColor: '#333333',
  secondaryTextColor: '#ededed',
  tertiaryColor: '#0a0a0a',
  tertiaryBorderColor: '#262626',
  tertiaryTextColor: '#a1a1a1',
  mainBkg: '#111111',
  nodeBorder: '#3f3f3f',
  nodeTextColor: '#ededed',
  lineColor: '#8f8f8f',
  textColor: '#ededed',
  titleColor: '#ededed',
  clusterBkg: '#0a0a0a',
  clusterBorder: '#333333',
  edgeLabelBackground: '#1a1a1a',
}

export const MERMAID_CONFIG = {
  securityLevel: 'loose' as const,
  theme: 'base' as const,
  themeVariables: INK_THEME,
}
