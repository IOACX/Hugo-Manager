export interface ThemePreset {
  name: string;
  folders: string[];
  url: string;
  description: string;
  descriptionEn: string;
}

export const themePresets: ThemePreset[] = [
  {
    name: 'Kanso',
    folders: ['kanso', 'hugo-theme-kanso'],
    url: 'https://github.com/IOACX/hugo-theme-kanso',
    description: '极简中英双语 Hugo 主题，支持自定义导航栏、亮暗模式与零依赖即时搜索',
    descriptionEn: 'Minimalist bilingual (EN/ZH) Hugo theme with custom navigation, dark mode, and instant search'
  }
];
