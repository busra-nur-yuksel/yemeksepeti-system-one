/**
 * Kontrollü Sunum & Test DEMO Verileri
 *
 * ÖNEMLİ:
 * - Bu veriler YALNIZCA Demo Modu açıkken kullanılır ve gerçek kullanıcı verileriyle ASLA karıştırılmaz.
 * - Her kayıt açıkça `isDemo: true` etiketi taşır; arayüzde DEMO rozeti ile gösterilir.
 * - Demo modu gerçek Yemeksepeti entegrasyonunun yerine geçmez.
 */

import { buildCandidateId } from './normalize.js';
import { buildPreferenceProfile } from '../preferences/preference-store.js';

export function createDemoScenario(now = Date.now()) {
  const candidates = [
    {
      candidateId: buildCandidateId('demo-r1', 'Anadolu Çorba & Ev Yemekleri (DEMO)', 'Süzme Mercimek Çorbası'),
      name: 'Süzme Mercimek Çorbası',
      restaurantName: 'Anadolu Çorba & Ev Yemekleri (DEMO)',
      restaurantId: 'demo-r1',
      restaurantUrl: 'https://www.yemeksepeti.com/',
      productUrl: null,
      category: 'Çorbalar',
      price: 135,
      imageUrl: null,
      clicks: 3,
      views: 4,
      dwellTime: 26000,
      lastViewedAt: now - 45000,
      addedToCart: false,
      availability: 'available',
      preferenceMatch: null,
      isDemo: true,
    },
    {
      candidateId: buildCandidateId('demo-r2', 'Karaköy Burger Evi (DEMO)', 'Klasik Smash Burger'),
      name: 'Klasik Smash Burger',
      restaurantName: 'Karaköy Burger Evi (DEMO)',
      restaurantId: 'demo-r2',
      restaurantUrl: 'https://www.yemeksepeti.com/',
      productUrl: null,
      category: 'Burger',
      price: 295,
      imageUrl: null,
      clicks: 2,
      views: 3,
      dwellTime: 18000,
      lastViewedAt: now - 90000,
      addedToCart: true,
      availability: 'available',
      preferenceMatch: null,
      isDemo: true,
    },
    {
      candidateId: buildCandidateId('demo-r3', 'Yeşil Kase Mutfağı (DEMO)', 'Izgara Tavuklu Sezar Salata'),
      name: 'Izgara Tavuklu Sezar Salata',
      restaurantName: 'Yeşil Kase Mutfağı (DEMO)',
      restaurantId: 'demo-r3',
      restaurantUrl: 'https://www.yemeksepeti.com/',
      productUrl: null,
      category: 'Salata',
      price: 240,
      imageUrl: null,
      clicks: 1,
      views: 2,
      dwellTime: 9500,
      lastViewedAt: now - 160000,
      addedToCart: false,
      availability: 'available',
      preferenceMatch: null,
      isDemo: true,
    },
    {
      candidateId: buildCandidateId('demo-r1', 'Anadolu Çorba & Ev Yemekleri (DEMO)', 'Ev Yapımı Mantı'),
      name: 'Ev Yapımı Mantı',
      restaurantName: 'Anadolu Çorba & Ev Yemekleri (DEMO)',
      restaurantId: 'demo-r1',
      restaurantUrl: 'https://www.yemeksepeti.com/',
      productUrl: null,
      category: 'Ev Yemekleri',
      price: 220,
      imageUrl: null,
      clicks: 2,
      views: 3,
      dwellTime: 14000,
      lastViewedAt: now - 120000,
      addedToCart: false,
      availability: 'available',
      preferenceMatch: null,
      isDemo: true,
    },
    {
      candidateId: buildCandidateId('demo-r4', 'Napoli Taş Fırın (DEMO)', 'Margherita Pizza'),
      name: 'Margherita Pizza',
      restaurantName: 'Napoli Taş Fırın (DEMO)',
      restaurantId: 'demo-r4',
      restaurantUrl: 'https://www.yemeksepeti.com/',
      productUrl: null,
      category: 'Pizza',
      price: 275,
      imageUrl: null,
      clicks: 1,
      views: 2,
      dwellTime: 8000,
      lastViewedAt: now - 210000,
      addedToCart: false,
      availability: 'available',
      preferenceMatch: null,
      isDemo: true,
    },
  ];

  const behaviorMetrics = {
    distinctDishes: candidates.length,
    totalCandidatesObserved: candidates.length,
    totalClicks: 9,
    repeatViews: 4,
    restaurantSwitches: 3,
    restaurantRevisits: 1,
    visitedRestaurantsCount: 4,
    categoriesViewed: ['Çorbalar', 'Burger', 'Salata', 'Ev Yemekleri', 'Pizza'],
    cartAdditions: 2,
    cartRemovals: 1,
    cartChurnEvents: 1,
    activeBrowsingMs: 195000,
    scrollReversals: 6,
  };

  const pastOrdersStore = {
    orders: [
      {
        orderId: 'demo-ord-1',
        restaurantId: 'demo-r1',
        restaurantName: 'Anadolu Çorba & Ev Yemekleri (DEMO)',
        dishes: ['Süzme Mercimek Çorbası'],
        totalPrice: 145,
        orderedAt: now - 5 * 24 * 60 * 60 * 1000,
        orderHour: 19,
        source: 'demo',
      },
      {
        orderId: 'demo-ord-2',
        restaurantId: 'demo-r1',
        restaurantName: 'Anadolu Çorba & Ev Yemekleri (DEMO)',
        dishes: ['Ev Yapımı Mantı'],
        totalPrice: 215,
        orderedAt: now - 10 * 24 * 60 * 60 * 1000,
        orderHour: 20,
        source: 'demo',
      },
      {
        orderId: 'demo-ord-3',
        restaurantId: 'demo-r2',
        restaurantName: 'Karaköy Burger Evi (DEMO)',
        dishes: ['Klasik Smash Burger'],
        totalPrice: 280,
        orderedAt: now - 14 * 24 * 60 * 60 * 1000,
        orderHour: 21,
        source: 'demo',
      },
    ],
  };

  const preferenceProfile = buildPreferenceProfile(pastOrdersStore, now);

  const weather = {
    locationKey: 'demo:34',
    cityLabel: 'İstanbul (DEMO)',
    temperatureC: 10.5,
    precipitationMm: 2.1,
    weatherCode: 61,
    condition: 'rain',
    labelTr: 'Yağmurlu',
    isRainy: true,
    fetchedAt: now,
    source: 'demo',
    isDemo: true,
  };

  return {
    isDemo: true,
    candidates,
    behaviorMetrics,
    preferenceProfile,
    weather,
    timestamp: now,
  };
}
