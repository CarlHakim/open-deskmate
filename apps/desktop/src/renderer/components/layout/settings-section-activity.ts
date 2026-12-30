import { createContext, useContext } from 'react';

// Keep unsaved forms mounted as people move between categories, without
// continuing to poll the host for information they cannot see.
export const SettingsSectionActive = createContext(true);
export const useSettingsSectionActive = () => useContext(SettingsSectionActive);
