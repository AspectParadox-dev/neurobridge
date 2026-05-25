/**
 * NeuroBridge — Root component
 *
 * A minimal single-screen app: no navigation library needed because
 * the entire experience lives on one screen. The pipeline hook manages
 * all state transitions (idle → connecting → ready → listening → processing).
 */

import React from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import HomeScreen from './src/screens/HomeScreen';

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" backgroundColor="#0f1117" />
      <HomeScreen />
    </SafeAreaProvider>
  );
}
