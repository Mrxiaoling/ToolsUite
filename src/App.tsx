import React, { useEffect } from 'react';
import { AppShell } from '@/components/workspace/AppShell';
import { applyThemeToDocument, useThemeStore } from '@/core/theme/useThemeStore';
import { useI18nStore } from '@/core/i18n';

export const App: React.FC = () => {
  const theme = useThemeStore((s) => s.theme);
  const locale = useI18nStore((s) => s.locale);

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  return <AppShell />;
};

export default App;
