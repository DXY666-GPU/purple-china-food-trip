(() => {
  'use strict';

  const state = {
    regions: [],
    snacks: [],
    filtered: [],
    visibleCount: 9,
    activeType: 'all',
    favorites: new Set(JSON.parse(localStorage.getItem('purpleJourneyFavorites') || '[]')),
    latestPlan: null,
  };

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];
  const money = (value) => `¥${Math.round(value).toLocaleString('zh-CN')}`;
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

  async function loadData() {
    try {
      const unifiedResponse = await fetch('data/complete_dataset_v6.json', { cache: 'no-store' });
      if (unifiedResponse.ok) {
        const dataset = await unifiedResponse.json();
        state.dataset = dataset;
        state.regions = dataset.regions || [];
        state.snacks = dataset.snack_choices || [];
      } else {
        const [regionResponse, snackResponse] = await Promise.all([
          fetch('data/china_regions.json', { cache: 'no-store' }),
          fetch('data/snack_choices_408.json', { cache: 'no-store' })
        ]);
        if (!regionResponse.ok) throw new Error(`REGIONS HTTP ${regionResponse.status}`);
        if (!snackResponse.ok) throw new Error(`SNACKS HTTP ${snackResponse.status}`);
        state.regions = await regionResponse.json();
        state.snacks = await snackResponse.json();
      }
      state.filtered = [...state.regions];
      initialize();
    } catch (error) {
      document.body.innerHTML = `<main style="padding:40px;font-family:sans-serif"><h1>数据加载失败</h1><p>请通过 start.bat、start.command 或 python3 main.py 启动，不要直接双击 index.html。</p><pre>${String(error)}</pre></main>`;
    }
  }

  function initialize() {
    populateRegionSelects();
    renderRegions();
    renderMetrics();
    renderCharts();
    updateFavoriteCount();
    bindEvents();
    initPetals();
  }

  function populateRegionSelects() {
    const foodSelect = $('#foodRegion');
    const tripSelect = $('#tripRegion');
    const manualSelect = $('#manualLocation');
    state.regions.forEach((region, index) => {
      const foodOption = document.createElement('option');
      foodOption.value = region.id;
      foodOption.textContent = region.name;
      foodSelect.appendChild(foodOption);

      const tripOption = document.createElement('option');
      tripOption.value = region.id;
      tripOption.textContent = `${region.name} · ${region.routeTheme}`;
      if (index === 18) tripOption.selected = true;
      tripSelect.appendChild(tripOption);

      const manualOption = document.createElement('option');
      manualOption.value = region.id;
      manualOption.textContent = `${region.name} · ${region.capital}`;
      manualSelect.appendChild(manualOption);
    });
  }

  function bindEvents() {
    $('#menuButton').addEventListener('click', () => $('#mobileNav').classList.toggle('open'));
    $$('#mobileNav a').forEach(a => a.addEventListener('click', () => $('#mobileNav').classList.remove('open')));

    $('#budgetForm').addEventListener('submit', event => {
      event.preventDefault();
      generateFoodMenu();
    });

    $('#snackForm').addEventListener('submit', event => {
      event.preventDefault();
      generateSnackChoiceMenu();
    });

    $('#locateButton').addEventListener('click', locateUser);
    $('#demoLocation').addEventListener('click', () => renderNearby(114.3054, 30.5931, '演示位置'));
    $('#manualLocationButton').addEventListener('click', renderManualNearby);

    $('#plannerForm').addEventListener('submit', event => {
      event.preventDefault();
      generateTripPlan();
    });

    $('#regionSearch').addEventListener('input', applyRegionFilters);
    $$('#typeFilters button').forEach(button => button.addEventListener('click', () => {
      $$('#typeFilters button').forEach(item => item.classList.remove('active'));
      button.classList.add('active');
      state.activeType = button.dataset.type;
      state.visibleCount = 9;
      applyRegionFilters();
    }));

    $('#showMoreRegions').addEventListener('click', () => {
      state.visibleCount += 9;
      renderRegions();
    });

    $('#dialogClose').addEventListener('click', () => $('#detailDialog').close());
    $('#favoriteClose').addEventListener('click', () => $('#favoriteDialog').close());
    $('#favoriteToggle').addEventListener('click', showFavorites);

    window.addEventListener('resize', debounce(renderCharts, 180));
  }

  function regionById(id) {
    return state.regions.find(region => region.id === id);
  }


  function shuffle(list) {
    const arr = [...list];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function hasTaste(item, taste) {
    return Array.isArray(item.tasteTags) && item.tasteTags.includes(taste);
  }

  function hasScene(item, scene) {
    return Array.isArray(item.sceneTags) && item.sceneTags.includes(scene);
  }

  function foodMatchesTaste(item, taste) {
    if (taste === 'all') return true;
    if (taste === 'spicy') return hasTaste(item, '偏辣');
    if (taste === 'light') return hasTaste(item, '清淡');
    if (taste === 'snack') return hasScene(item, '街头小吃') || hasScene(item, '早餐');
    if (taste === 'meal') return hasScene(item, '正餐') || hasScene(item, '主食');
    return true;
  }

  function tasteLabelFromFoodSelect(value) {
    return { spicy: '偏辣', light: '清淡', snack: '小吃优先', meal: '正餐优先', all: '不限口味' }[value] || '不限口味';
  }

  function convertSnackToFood(snack) {
    return {
      name: snack.name,
      price: [snack.priceMin, snack.priceMax],
      desc: snack.desc || snack.recommendScene || '',
      tags: snack.allTags || [],
      tasteTags: snack.tasteTags || [],
      sceneTags: snack.sceneTags || [],
      category: snack.category || '地方小吃',
      fromSnackDataset: true,
      province: snack.province
    };
  }

  function generateFoodMenu() {
    const budget = Number($('#foodBudget').value);
    const people = Number($('#foodPeople').value);
    const regionId = $('#foodRegion').value;
    const taste = $('#foodTaste').value;

    if (!Number.isFinite(budget) || budget < 10) {
      showToast('请输入不少于 10 元的预算');
      return;
    }

    const strictTaste = taste === 'spicy' ? '偏辣' : taste === 'light' ? '清淡' : null;
    let region = regionId === 'all'
      ? shuffle(state.regions)[0]
      : regionById(regionId);

    let candidates = shuffle(region.foods.map(item => ({ ...item })));
    let sourceNote = '省域代表美食';
    if (taste !== 'all') {
      candidates = candidates.filter(item => foodMatchesTaste(item, taste));
    }

    // If the selected province has too few strict taste matches, still keep the taste filter,
    // but draw from the checked snack dataset instead of returning unrelated food.
    if (strictTaste && candidates.length < 3) {
      const localSnacks = state.snacks
        .filter(snack => snack.province === region.name && hasTaste(snack, strictTaste))
        .map(convertSnackToFood);
      if (localSnacks.length >= 3) {
        candidates = shuffle(localSnacks);
        sourceNote = '本地已校验小吃';
      } else {
        const nationalSnacks = state.snacks
          .filter(snack => hasTaste(snack, strictTaste))
          .map(convertSnackToFood);
        candidates = shuffle(nationalSnacks);
        region = { ...region, name: `${region.name} / 全国${strictTaste}补充` };
        sourceNote = `全国${strictTaste}补充池`;
      }
    }

    if (!candidates.length) {
      candidates = shuffle(region.foods.map(item => ({ ...item })));
      sourceNote = '该筛选候选较少，已返回本地综合池';
    }

    const target = budget * 0.9;
    const selected = [];
    let total = 0;
    const desiredCount = budget / people < 45 ? 3 : budget / people < 100 ? 5 : 6;

    const pool = shuffle(candidates)
      .map(item => {
        const midpoint = Math.round((item.price[0] + item.price[1]) / 2);
        const scaled = people <= 2 ? midpoint : Math.round(midpoint * (1 + (people - 2) * 0.32));
        const budgetFit = Math.max(0, 12 - Math.abs(scaled - target / desiredCount) / 8);
        const tasteBoost = strictTaste && hasTaste(item, strictTaste) ? 20 : 0;
        return { ...item, midpoint, scaled, randomScore: budgetFit + tasteBoost + Math.random() * 8 };
      })
      .sort((a, b) => b.randomScore - a.randomScore);

    for (const item of pool) {
      if (selected.length < desiredCount && total + item.scaled <= budget && !selected.some(x => x.name === item.name)) {
        selected.push({ ...item, estimate: item.scaled });
        total += item.scaled;
      }
    }

    if (!selected.length) {
      const affordable = pool.filter(item => item.price[0] <= budget).sort((a, b) => a.price[0] - b.price[0]);
      const fallback = affordable[0] || pool.sort((a, b) => a.price[0] - b.price[0])[0];
      selected.push({ ...fallback, estimate: Math.min(budget, fallback.price[0]) });
      total = selected[0].estimate;
    }

    const remaining = Math.max(0, budget - total);
    const fullness = clamp(Math.round((total / budget) * 100), 0, 100);
    const level = budget / people < 45 ? '轻量尝鲜' : budget / people < 110 ? '舒适组合' : '品质体验';
    const tasteLine = tasteLabelFromFoodSelect(taste);

    $('#budgetResult').innerHTML = `
      <div class="menu-head">
        <div>
          <span class="section-kicker">${region.name} · ${level} · ${tasteLine}</span>
          <h3>${people} 人地方特色美食菜单</h3>
          <p>预算使用率 ${fullness}% · 预计剩余 ${money(remaining)} · ${sourceNote}</p>
        </div>
        <div class="menu-total"><span>预计合计</span><b>${money(total)}</b></div>
      </div>
      <div class="menu-items">
        ${selected.map((item, index) => `
          <article class="menu-item">
            <div class="menu-num">${String(index + 1).padStart(2, '0')}</div>
            <div class="menu-info"><b>${item.name}</b><p>${item.desc}</p><small class="tag-text">${[...(item.tasteTags || []), ...(item.sceneTags || [])].slice(0, 5).join(' / ')}</small></div>
            <div class="menu-price"><b>${money(item.estimate)}</b><span>参考 ${money(item.price[0])}—${money(item.price[1])}</span></div>
          </article>
        `).join('')}
      </div>
      <div class="menu-foot"><span>建议：${remaining > budget * .2 ? '可再增加饮品、甜品或一份小吃' : '预算利用较充分，可直接照单选择'}</span><strong>${strictTaste ? '已严格匹配' + strictTaste : region.routeTheme || '地方风味'}</strong></div>
    `;
    showToast('菜单已生成');
  }

  function snackMatchesPriceBand(snack, band) {
    if (band === 'low') return snack.avgPrice <= 20;
    if (band === 'mid') return snack.avgPrice > 20 && snack.avgPrice <= 50;
    if (band === 'high') return snack.avgPrice > 50;
    return true;
  }

  function snackMatchesTaste(snack, taste) {
    if (taste === 'all') return true;
    if (['甜品', '清淡', '偏辣', '爆辣'].includes(taste)) return hasTaste(snack, taste);
    return hasScene(snack, taste);
  }

  function snackScore(snack, taste, budgetPerPerson) {
    let score = Math.random() * 10;
    if (snackMatchesTaste(snack, taste)) score += 18;
    if (snack.avgPrice <= budgetPerPerson) score += 8;
    if (snack.avgPrice <= budgetPerPerson * .65) score += 5;
    score += Math.max(0, 8 - Math.abs(snack.avgPrice - budgetPerPerson * .45) / 8);
    return score;
  }

  function pickSnackSet(candidates, budget, people, maxCount = 7) {
    const selected = [];
    let total = 0;
    const desired = clamp(Math.floor(budget / Math.max(18, 22 * people)) + 2, 3, maxCount);
    const pool = shuffle(candidates).sort((a, b) => b.score - a.score);
    for (const snack of pool) {
      const scaled = Math.max(snack.priceMin, Math.round(snack.avgPrice * (people <= 1 ? 1 : 1 + (people - 1) * .55)));
      if (selected.length < desired && total + scaled <= budget && !selected.some(item => item.name === snack.name && item.province === snack.province)) {
        selected.push({ ...snack, estimate: scaled });
        total += scaled;
      }
    }
    if (!selected.length && pool.length) {
      const cheapest = [...pool].sort((a, b) => a.priceMin - b.priceMin)[0];
      selected.push({ ...cheapest, estimate: Math.min(budget, cheapest.avgPrice) });
      total = selected[0].estimate;
    }
    return { selected, total };
  }

  function generateSnackChoiceMenu() {
    const budget = Number($('#snackBudget').value);
    const people = Number($('#snackPeople').value);
    const taste = $('#snackTaste').value;
    const band = $('#snackPriceBand').value;
    if (!Number.isFinite(budget) || budget < 6) {
      showToast('请输入不少于 6 元的预算');
      return;
    }
    const budgetPerPerson = budget / Math.max(1, people);
    let candidates = state.snacks
      .filter(snack => snackMatchesPriceBand(snack, band))
      .filter(snack => snackMatchesTaste(snack, taste));

    let loosenNote = '';
    if (candidates.length < 6) {
      const keepTaste = state.snacks.filter(snack => snackMatchesTaste(snack, taste));
      if (keepTaste.length >= 6 && taste !== 'all') {
        candidates = keepTaste;
        loosenNote = '价格区间候选较少，已放宽价格但保留口味标签';
      } else {
        candidates = state.snacks.filter(snack => snackMatchesPriceBand(snack, band));
        loosenNote = taste === 'all' ? '' : '该口味候选较少，展示同价位综合灵感';
      }
    }

    candidates = shuffle(candidates).map(snack => ({ ...snack, score: snackScore(snack, taste, budgetPerPerson) }));
    const { selected, total } = pickSnackSet(candidates, budget, people, 7);
    const remaining = Math.max(0, budget - total);
    const provinceLine = [...new Set(selected.map(item => item.shortProvince))].slice(0, 6).join('、') || '全国';
    const tasteLine = taste === 'all' ? '随机不设限' : taste;
    $('#snackResult').innerHTML = `
      <div class="snack-head">
        <div><span class="section-kicker">${tasteLine} · ${provinceLine}</span><h3>今日随机不纠结组合</h3><p>${people} 人 · 预计 ${money(total)} · 剩余 ${money(remaining)} · 从 ${state.snacks.length} 条小吃中随机筛选${loosenNote ? ' · ' + loosenNote : ''}</p></div>
        <strong id="rerollSnack">还想换一批</strong>
      </div>
      <div class="snack-grid">
        ${selected.map((item, idx) => `
          <article class="snack-card">
            <div class="snack-index">${String(idx + 1).padStart(2, '0')}</div>
            <h4>${item.name}</h4>
            <p>${item.province} · ${item.category} · ${item.recommendScene}</p>
            <small class="tag-text">${[...(item.tasteTags || []), ...(item.sceneTags || [])].slice(0, 6).join(' / ')}</small>
            <div class="price-line"><span>参考 ${money(item.priceMin)}—${money(item.priceMax)}</span><b>${money(item.estimate)}</b></div>
          </article>
        `).join('')}
      </div>
      <div class="choice-tip"><b>选择建议：</b>${taste === '爆辣' ? '爆辣优先时建议搭配甜品或饮品。' : taste === '甜品' ? '甜品组合适合饭后或下午茶，也可以加一份咸口主食。' : '这里每次点击都会重新随机；先选价格落在预算 40% 左右的主食，再搭配一个小吃或饮品。'}</div>
    `;
    const reroll = $('#rerollSnack');
    if (reroll) reroll.addEventListener('click', generateSnackChoiceMenu);
    showToast('小吃选择已随机生成');
  }

  function locateUser() {
    if (!navigator.geolocation) {
      showToast('当前浏览器不支持定位，已使用演示位置');
      renderNearby(114.3054, 30.5931, '演示位置');
      return;
    }
    const button = $('#locateButton');
    const original = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '正在定位…';
    navigator.geolocation.getCurrentPosition(
      position => {
        button.disabled = false;
        button.innerHTML = original;
        renderNearby(position.coords.longitude, position.coords.latitude, '当前位置');
      },
      () => {
        button.disabled = false;
        button.innerHTML = original;
        showToast('未获得定位权限，已使用演示位置');
        renderNearby(114.3054, 30.5931, '演示位置');
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 }
    );
  }

  function haversine(lon1, lat1, lon2, lat2) {
    const rad = value => value * Math.PI / 180;
    const earth = 6371;
    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return earth * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function renderManualNearby() {
    const regionId = $('#manualLocation').value;
    if (!regionId) {
      showToast('请先选择一个省级地区');
      return;
    }
    const region = regionById(regionId);
    if (!region) return;
    renderNearby(region.center[0], region.center[1], '手动选择', region.id, $('#manualTaste').value);
  }

  function renderNearby(lon, lat, sourceLabel, forcedRegionId = null, taste = null) {
    const ranked = state.regions
      .map(region => ({ ...region, distance: haversine(lon, lat, region.center[0], region.center[1]) }))
      .sort((a, b) => a.distance - b.distance);
    const nearest = forcedRegionId ? regionById(forcedRegionId) : ranked[0];
    nearest.distance = forcedRegionId ? 0 : ranked[0].distance;
    const backup = ranked.filter(item => item.id !== nearest.id).slice(0, 3);
    const wantedTaste = taste || $('#manualTaste').value || 'all';
    const provinceNames = new Set([nearest.name, ...backup.map(r => r.name)]);
    let localSnacks = state.snacks
      .filter(snack => provinceNames.has(snack.province))
      .filter(snack => snackMatchesTaste(snack, wantedTaste));
    let note = '';
    if (localSnacks.length < 6 && wantedTaste !== 'all') {
      localSnacks = state.snacks.filter(snack => snack.province === nearest.name);
      note = '该口味在当前位置候选较少，已展示本地综合小吃；手动切换口味可继续筛选。';
    }
    const displaySnacks = shuffle(localSnacks).slice(0, 10);
    $('#locationResult').innerHTML = `
      <div class="nearby-head">
        <div><span class="section-kicker">${sourceLabel} · ${wantedTaste === 'all' ? '随机风味' : wantedTaste}</span><h3>${nearest.name}</h3><p>中心城市：${nearest.capital} · 自动定位或手动选择均使用 v6 已校验小吃数据集</p></div>
        <span class="distance-pill">${forcedRegionId ? '手选位置' : `约 ${Math.round(nearest.distance)} km`}</span>
      </div>
      <div class="nearby-grid flavor-grid">
        ${displaySnacks.slice(0, 8).map(snack => `<article class="nearby-card"><small>${[...(snack.tasteTags || []), ...(snack.sceneTags || [])].slice(0, 3).join(' / ')}</small><b>${snack.name}</b><p>${snack.province} · 参考 ${money(snack.priceMin)}—${money(snack.priceMax)} · ${snack.recommendScene}</p></article>`).join('')}
      </div>
      <div class="flavor-map" aria-label="附近风味点位示意图">
        ${renderPointMap(displaySnacks.slice(0, 10), `${nearest.shortName}风味点位`, 'snack')}
      </div>
      <div class="nearby-tip">附近备选：${backup.map(item => `${item.name}（约 ${Math.round(item.distance)} km）`).join('、')}。${note || '地图点位为前端演示坐标，适合课程项目展示筛选逻辑。'}</div>
    `;
  }

  function generateTripPlan() {
    const region = regionById($('#tripRegion').value);
    const days = Number($('#tripDays').value);
    const budget = Number($('#tripBudget').value);
    const pace = $('#tripPace').value;
    const season = $('#tripSeason').value;
    const people = Number($('#tripPeople').value);
    const avoidPeak = $('#avoidPeak').checked;

    if (!region || budget < 100) {
      showToast('请检查目标地区和预算');
      return;
    }

    const attractionsPerDay = pace === 'relaxed' ? 2 : pace === 'balanced' ? 3 : 4;
    const mealsPerDay = 3;
    const paceName = { relaxed: '松弛慢游', balanced: '均衡充实', intense: '高效打卡' }[pace];
    const rotate = (list, offset) => list.map((_, index) => list[(index + offset) % list.length]);
    const cycle = (list, count) => Array.from({ length: count }, (_, index) => list[index % list.length]);
    const rotatedAttractions = rotate(region.attractions, (days + season.length + region.shortName.length) % region.attractions.length);
    const rotatedFoods = rotate(region.foods, (days * 2 + people) % region.foods.length);
    const allAttractions = cycle(rotatedAttractions, days * attractionsPerDay);
    const allFoods = cycle(rotatedFoods, days * mealsPerDay);

    const accommodationPerNight = budget < 900 ? 120 : budget < 2200 ? 220 : 420;
    const transportBase = Math.round(Math.max(80, budget * .14));
    const fixedAccommodation = accommodationPerNight * Math.max(0, days - 1);
    const dailyFlexible = Math.max(90, (budget - transportBase - fixedAccommodation) / days);

    const dayPlans = [];
    for (let day = 0; day < days; day++) {
      const attractions = allAttractions.slice(day * attractionsPerDay, day * attractionsPerDay + attractionsPerDay);
      const foods = allFoods.slice(day * mealsPerDay, day * mealsPerDay + mealsPerDay);
      const ticket = attractions.reduce((sum, item) => sum + item.ticket, 0);
      const foodRaw = foods.reduce((sum, item) => sum + (item.price[0] + item.price[1]) / 2, 0);
      const foodCost = Math.round(Math.min(foodRaw, Math.max(75, dailyFlexible * .46)));
      const localTransport = Math.max(35, Math.round(dailyFlexible * .18));
      const accommodation = day < days - 1 ? accommodationPerNight : 0;
      const dayCost = ticket + foodCost + localTransport + accommodation;
      const timeSlots = attractions.map((item, idx) => {
        const labels = avoidPeak
          ? ['08:30 早场', '10:40 串联', '14:30 午后', '17:00 夜游']
          : ['上午', '中午', '下午', '傍晚'];
        return { label: labels[idx] || `第${idx + 1}站`, item };
      });
      const focus = attractions.map(item => item.kind).filter((item, idx, arr) => arr.indexOf(item) === idx).slice(0, 3).join(' / ');
      dayPlans.push({ day: day + 1, attractions, foods, ticket, foodCost, localTransport, accommodation, dayCost, timeSlots, focus });
    }

    const totalAllocated = Math.round(transportBase + dayPlans.reduce((sum, day) => sum + day.dayCost, 0));
    const usage = Math.round((totalAllocated / budget) * 100);
    const ringUsage = clamp(usage, 0, 100);
    const health = usage <= 90 ? '宽松' : usage <= 105 ? '合理' : usage <= 125 ? '偏紧' : '超预算';
    const spare = budget - totalAllocated;

    state.latestPlan = { region, days, budget, paceName, season, people, avoidPeak, dayPlans, totalAllocated, usage, health, transportBase, accommodationPerNight };

    $('#budgetHealth').textContent = `${health} · ${usage}%`;
    $('#budgetRing').style.background = usage > 100
      ? `conic-gradient(#d982b5 0 ${ringUsage}%, #eee8f7 ${ringUsage}% 100%)`
      : `conic-gradient(#8f72d8 0 ${ringUsage}%, #eee8f7 ${ringUsage}% 100%)`;
    $('#budgetRing strong').textContent = `${usage}%`;
    const summaryItems = $$('#plannerSummary .summary-list b');
    summaryItems[0].textContent = region.type === '特别行政区' ? '地铁 / 步行优先' : '高铁 / 公交 / 网约车';
    summaryItems[1].textContent = season;
    summaryItems[2].textContent = region.foods.slice(0, 3).map(item => item.name).join('、');

    $('#itineraryOutput').innerHTML = `
      <div class="itinerary-head">
        <div><h3>${region.shortName} · ${days} 日${paceName}精细方案</h3><p>${season} · ${people} 人 · 每日 ${attractionsPerDay} 景 + ${mealsPerDay} 餐 · 主题：${region.routeTheme}</p></div>
        <div class="itinerary-actions"><button class="small-button" data-action="save-plan">收藏地区</button><button class="small-button" data-action="export-plan">导出 TXT</button></div>
      </div>
      <div class="plan-overview">
        <p><b>跨城/抵离</b><span>${money(transportBase)}</span></p>
        <p><b>住宿参考</b><span>${money(accommodationPerNight)}/晚</span></p>
        <p><b>数据池</b><span>${region.foodCount} 种美食 · ${region.attractionCount} 个景点</span></p>
        <p><b>预算状态</b><span>${spare >= 0 ? `机动 ${money(spare)}` : `超出 ${money(Math.abs(spare))}`}</span></p>
      </div>
      ${renderTripMap(region, dayPlans)}
      <div class="day-list">
        ${dayPlans.map(plan => `
          <article class="day-card rich-day-card">
            <div class="day-label"><span>DAY</span><b>${String(plan.day).padStart(2, '0')}</b></div>
            <div class="day-main">
              <h4>${plan.attractions.map(item => item.name).join(' · ')}</h4>
              <div class="route-steps">${plan.timeSlots.map((slot, idx) => `${idx ? '<i>→</i>' : ''}<span><b>${slot.label}</b>${slot.item.name}</span>`).join('')}</div>
              <div class="meal-line"><b>三餐/加餐：</b>${plan.foods.map((item, idx) => `${['早','午','晚'][idx] || '加'}：${item.name}`).join('　')}</div>
              <div class="day-cost-lines"><p>主题：${plan.focus}</p><p>费用：景点门票 ${money(plan.ticket)}，餐食 ${money(plan.foodCost)}，市内交通 ${money(plan.localTransport)}，${plan.accommodation ? `住宿 ${money(plan.accommodation)}` : '当日返程/离境不计住宿'}。</p></div>
              ${avoidPeak ? `<div class="peak-note">错峰干货：${region.peakTips[(plan.day - 1) % region.peakTips.length]}</div>` : ''}
            </div>
            <div class="day-cost"><b>${money(plan.dayCost)}</b><span>当日参考</span></div>
          </article>
        `).join('')}
        <div class="menu-foot"><span>预计总分配 ${money(totalAllocated)}，${spare >= 0 ? `保留机动资金 ${money(spare)}` : `超出预算约 ${money(Math.abs(spare))}`}</span><strong>${health}预算</strong></div>
      </div>
    `;

    $('[data-action="save-plan"]').addEventListener('click', () => toggleFavorite(region.id));
    $('[data-action="export-plan"]').addEventListener('click', exportPlan);
    showToast('深度行程已生成');
  }

  function exportPlan() {
    if (!state.latestPlan) return;
    const plan = state.latestPlan;
    const lines = [
      `紫境食旅｜${plan.region.name}${plan.days}日旅行方案`,
      `主题：${plan.region.routeTheme}`,
      `节奏：${plan.paceName}｜季节：${plan.season}｜人数：${plan.people}人`,
      `预算：${money(plan.budget)}｜预计分配：${money(plan.totalAllocated)}｜预算健康度：${plan.health}（${plan.usage}%）`,
      `跨城/抵离预留：${money(plan.transportBase)}｜住宿参考：${money(plan.accommodationPerNight)}/晚`,
      '',
      ...plan.dayPlans.flatMap(day => [
        `DAY ${String(day.day).padStart(2, '0')}`,
        `路线：${day.timeSlots.map(slot => `${slot.label} ${slot.item.name}`).join(' → ')}`,
        `餐食：${day.foods.map((item, idx) => `${['早','午','晚'][idx] || '加'}：${item.name}`).join('、')}`,
        `费用：${money(day.dayCost)}（门票 ${money(day.ticket)}｜餐食 ${money(day.foodCost)}｜市内交通 ${money(day.localTransport)}${day.accommodation ? `｜住宿 ${money(day.accommodation)}` : ''}）`,
        ''
      ]),
      '说明：价格、门票和路线仅作课程项目预算参考。'
    ];
    const blob = new Blob([lines.join('\r\n')], { type: 'text/plain;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${plan.region.shortName}_${plan.days}day_plan.txt`;
    link.click();
    URL.revokeObjectURL(link.href);
    showToast('行程文本已导出');
  }

  function applyRegionFilters() {
    const keyword = $('#regionSearch').value.trim().toLowerCase();
    state.filtered = state.regions.filter(region => {
      const matchesType = state.activeType === 'all' || region.type === state.activeType;
      const haystack = [region.name, region.shortName, region.capital, region.routeTheme, ...region.cities, ...region.foods.flatMap(item => [item.name, item.desc, ...(item.tags || [])]), ...region.attractions.flatMap(item => [item.name, item.kind, item.time])].join(' ').toLowerCase();
      return matchesType && (!keyword || haystack.includes(keyword));
    });
    state.visibleCount = 9;
    renderRegions();
  }

  function renderRegions() {
    const grid = $('#regionGrid');
    const items = state.filtered.slice(0, state.visibleCount);
    grid.innerHTML = items.map((region, index) => {
      const fav = state.favorites.has(region.id);
      return `
        <article class="region-card">
          <div class="region-cover tone-${(state.regions.indexOf(region) + index) % 5}">
            <div><small>${region.type.toUpperCase()} · ${region.capital}</small><h3>${region.name}</h3></div>
            <span class="region-symbol">${region.shortName.slice(0, 1)}</span>
          </div>
          <div class="region-body">
            <div class="region-meta"><div><b>${region.foodCount}</b><span>特色美食</span></div><div><b>${region.attractionCount}</b><span>代表景点</span></div><div><b>${money(region.dailyBudget[0])}</b><span>日预算起</span></div></div>
            <div class="region-highlights">${region.foods.slice(0, 4).map(item => `<span>${item.name}</span>`).join('')}${region.attractions.slice(0, 3).map(item => `<span>${item.name}</span>`).join('')}</div>
            <div class="region-actions"><button class="view-button" data-view="${region.id}">查看完整资料</button><button class="fav-button ${fav ? 'active' : ''}" data-fav="${region.id}">${fav ? '♥' : '♡'}</button></div>
          </div>
        </article>
      `;
    }).join('');

    if (!items.length) {
      grid.innerHTML = '<div class="empty-favorites" style="grid-column:1/-1">没有找到匹配地区，请更换关键词。</div>';
    }

    $$('[data-view]', grid).forEach(button => button.addEventListener('click', () => showRegionDetail(button.dataset.view)));
    $$('[data-fav]', grid).forEach(button => button.addEventListener('click', () => toggleFavorite(button.dataset.fav)));
    $('#showMoreRegions').style.display = state.visibleCount < state.filtered.length ? 'flex' : 'none';
  }

  function showRegionDetail(id) {
    const region = regionById(id);
    if (!region) return;
    $('#dialogContent').innerHTML = `
      <div class="detail-hero"><small>${region.type} · CAPITAL ${region.capital}</small><h2>${region.name}</h2><p>${region.routeTheme}｜最佳季节：${region.bestSeason}｜建议 ${region.suggestedDays}</p></div>
      <div class="detail-content">
        <div class="detail-grid">
          <section class="detail-section"><h4>20 种代表美食与参考价</h4><div class="detail-list rich-detail-list">${region.foods.map(item => `<div><b>${item.name}<small>${item.desc}</small></b><span>${money(item.price[0])}—${money(item.price[1])}<em>${(item.tags || []).slice(0, 2).join(' · ')}</em></span></div>`).join('')}</div></section>
          <section class="detail-section"><h4>20 个代表景点与参考门票</h4><div class="detail-list rich-detail-list">${region.attractions.map(item => `<div><b>${item.name}<small>${item.kind}</small></b><span>${item.ticket ? money(item.ticket) : '免费'}<em>${item.time}</em></span></div>`).join('')}</div></section>
          <section class="detail-section"><h4>预算参考</h4><div class="detail-list"><div><b>经济型</b><span>${money(region.dailyBudget[0])}/人/天</span></div><div><b>舒适型</b><span>${money(region.dailyBudget[1])}/人/天</span></div><div><b>品质型</b><span>${money(region.dailyBudget[2])}/人/天</span></div></div></section>
          <section class="detail-section"><h4>代表城市</h4><div class="region-highlights">${region.cities.map(city => `<span>${city}</span>`).join('')}</div></section>
          <section class="detail-section full"><h4>错峰与出行提示</h4><ul class="tip-list">${region.peakTips.map(tip => `<li>${tip}</li>`).join('')}</ul></section>
        </div>
      </div>
    `;
    $('#detailDialog').showModal();
  }

  function toggleFavorite(id) {
    if (state.favorites.has(id)) {
      state.favorites.delete(id);
      showToast('已取消收藏');
    } else {
      state.favorites.add(id);
      showToast('已加入收藏');
    }
    localStorage.setItem('purpleJourneyFavorites', JSON.stringify([...state.favorites]));
    updateFavoriteCount();
    renderRegions();
  }

  function updateFavoriteCount() {
    $('#favoriteCount').textContent = state.favorites.size;
  }

  function showFavorites() {
    const list = [...state.favorites].map(regionById).filter(Boolean);
    $('#favoriteList').innerHTML = list.length
      ? `<div class="favorite-list">${list.map(region => `<div class="favorite-item"><div><b>${region.name}</b><span>${region.routeTheme}</span></div><button data-remove="${region.id}">移除</button></div>`).join('')}</div>`
      : '<div class="empty-favorites">还没有收藏地区。浏览省域资料时点击爱心即可收藏。</div>';
    $$('[data-remove]', $('#favoriteList')).forEach(button => button.addEventListener('click', () => {
      toggleFavorite(button.dataset.remove);
      showFavorites();
    }));
    $('#favoriteDialog').showModal();
  }

  function normalizePoints(items) {
    const points = items.filter(item => item.coord && item.coord.length === 2);
    if (!points.length) return [];
    const lons = points.map(item => item.coord[0]);
    const lats = points.map(item => item.coord[1]);
    const minLon = Math.min(...lons), maxLon = Math.max(...lons);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats);
    const spanLon = Math.max(.2, maxLon - minLon);
    const spanLat = Math.max(.2, maxLat - minLat);
    return points.map((item, idx) => ({
      ...item,
      mapX: 8 + ((item.coord[0] - minLon) / spanLon) * 84,
      mapY: 88 - ((item.coord[1] - minLat) / spanLat) * 76,
      mapIndex: idx + 1
    }));
  }

  function renderPointMap(items, title, mode = 'route') {
    const points = normalizePoints(items);
    if (!points.length) return '';
    const line = mode === 'route'
      ? `<polyline points="${points.map(p => `${p.mapX},${p.mapY}`).join(' ')}" fill="none" stroke="rgba(126,93,184,.48)" stroke-width="1.7" stroke-dasharray="4 4"/>`
      : '';
    return `
      <div class="map-card ${mode === 'snack' ? 'snack-map-card' : ''}">
        <div class="map-copy"><span>${mode === 'snack' ? 'FOOD MAP' : 'ROUTE MAP'}</span><h4>${title}</h4><p>点位用于前端视觉化展示，可帮助你一眼看出路线顺序和风味分布。</p></div>
        <svg viewBox="0 0 100 100" role="img" aria-label="点位地图">
          <defs><radialGradient id="mapGlow" cx="50%" cy="50%" r="60%"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#efe7ff"/></radialGradient></defs>
          <rect x="3" y="3" width="94" height="94" rx="18" fill="url(#mapGlow)"/>
          <path d="M12 74 C22 50, 34 64, 42 38 S65 23, 83 45 S90 70, 76 82 S40 86, 12 74Z" fill="rgba(177,151,226,.13)" stroke="rgba(126,93,184,.16)"/>
          <path d="M18 26 C34 18, 55 18, 75 27" fill="none" stroke="rgba(126,93,184,.12)" stroke-width="1"/>
          <path d="M16 51 C36 43, 60 48, 86 39" fill="none" stroke="rgba(126,93,184,.10)" stroke-width="1"/>
          ${line}
          ${points.map(p => `<g class="map-point" transform="translate(${p.mapX} ${p.mapY})"><circle r="4.8"/><text y="1.8">${p.mapIndex}</text></g>`).join('')}
        </svg>
        <div class="map-list">${points.slice(0, 12).map(p => `<p><b>${p.mapIndex}</b><span>${p.name}</span></p>`).join('')}</div>
      </div>
    `;
  }

  function renderTripMap(region, dayPlans) {
    const routeItems = dayPlans.flatMap(day => day.attractions.map(item => ({ ...item, name: `D${day.day} · ${item.name}` })));
    return renderPointMap(routeItems, `${region.shortName}${dayPlans.length}日路线点位`, 'route');
  }

  function renderMetrics() {
    const avgFood = state.regions.reduce((sum, item) => sum + item.avgFoodPrice, 0) / state.regions.length;
    const avgTicket = state.regions.reduce((sum, item) => sum + item.avgTicket, 0) / state.regions.length;
    const avgComfort = state.regions.reduce((sum, item) => sum + item.dailyBudget[1], 0) / state.regions.length;
    const metrics = [
      ['REGIONS', state.regions.length, '省级行政区完整覆盖'],
      ['FOODS', state.regions.reduce((sum, item) => sum + item.foodCount, 0), `平均参考 ${money(avgFood)}`],
      ['ATTRACTIONS', state.regions.reduce((sum, item) => sum + item.attractionCount, 0), `平均门票 ${money(avgTicket)}`],
      ['SNACK CHOICE', state.snacks.length, '新增小吃选择数据'],
    ];
    $('#metricRow').innerHTML = metrics.map(item => `<article class="metric-card"><span>${item[0]}</span><b>${item[1]}</b><small>${item[2]}</small></article>`).join('');
  }

  function renderCharts() {
    if (!state.regions.length) return;
    drawDonut($('#typeChart'), [23, 5, 4, 2], ['省', '自治区', '直辖市', '特别行政区']);
    const budgetAverages = [0, 1, 2].map(i => Math.round(state.regions.reduce((sum, r) => sum + r.dailyBudget[i], 0) / state.regions.length));
    drawBars($('#budgetChart'), ['经济型', '舒适型', '品质型'], budgetAverages, true);
    const top = [...state.regions].sort((a, b) => b.avgFoodPrice - a.avgFoodPrice).slice(0, 12).reverse();
    drawHorizontalBars($('#foodChart'), top.map(item => item.shortName), top.map(item => item.avgFoodPrice));
  }

  function setupCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const cssWidth = Math.max(300, rect.width || canvas.width);
    const cssHeight = canvas.id === 'foodChart' ? 360 : Number(canvas.getAttribute('height')) || 320;
    canvas.width = cssWidth * ratio;
    canvas.height = cssHeight * ratio;
    canvas.style.height = `${cssHeight}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { ctx, width: cssWidth, height: cssHeight };
  }

  function drawDonut(canvas, values, labels) {
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    const total = values.reduce((a, b) => a + b, 0);
    const colors = ['#8f72d8', '#b99cdf', '#80a6d6', '#d5a5c7'];
    const cx = width * .34, cy = height * .5, radius = Math.min(width, height) * .29;
    let start = -Math.PI / 2;
    values.forEach((value, index) => {
      const angle = value / total * Math.PI * 2;
      ctx.beginPath(); ctx.strokeStyle = colors[index]; ctx.lineWidth = 26; ctx.lineCap = 'butt';
      ctx.arc(cx, cy, radius, start, start + angle); ctx.stroke(); start += angle;
    });
    ctx.fillStyle = '#2b2440'; ctx.font = '800 26px system-ui'; ctx.textAlign = 'center'; ctx.fillText(total, cx, cy + 5);
    ctx.fillStyle = '#8b8395'; ctx.font = '10px system-ui'; ctx.fillText('地区总数', cx, cy + 24);
    const lx = width * .65;
    labels.forEach((label, index) => {
      const y = 68 + index * 51;
      ctx.fillStyle = colors[index]; ctx.beginPath(); ctx.roundRect(lx, y, 13, 13, 4); ctx.fill();
      ctx.fillStyle = '#40374e'; ctx.font = '700 11px system-ui'; ctx.textAlign = 'left'; ctx.fillText(label, lx + 22, y + 10);
      ctx.fillStyle = '#8b8395'; ctx.font = '10px system-ui'; ctx.fillText(`${values[index]} 个 · ${Math.round(values[index] / total * 100)}%`, lx + 22, y + 28);
    });
  }

  function drawBars(canvas, labels, values, withMoney = false) {
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    const padding = { left: 45, right: 20, top: 25, bottom: 45 };
    const max = Math.max(...values) * 1.18;
    const chartH = height - padding.top - padding.bottom;
    const chartW = width - padding.left - padding.right;
    ctx.strokeStyle = 'rgba(117,87,170,.12)'; ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = padding.top + chartH * i / 4;
      ctx.beginPath(); ctx.moveTo(padding.left, y); ctx.lineTo(width - padding.right, y); ctx.stroke();
    }
    const slot = chartW / values.length;
    values.forEach((value, index) => {
      const barW = Math.min(76, slot * .52);
      const barH = value / max * chartH;
      const x = padding.left + slot * index + (slot - barW) / 2;
      const y = padding.top + chartH - barH;
      const gradient = ctx.createLinearGradient(0, y, 0, y + barH); gradient.addColorStop(0, '#8f72d8'); gradient.addColorStop(1, '#c8b6f2');
      ctx.fillStyle = gradient; ctx.beginPath(); ctx.roundRect(x, y, barW, barH, 10); ctx.fill();
      ctx.fillStyle = '#443851'; ctx.font = '800 12px system-ui'; ctx.textAlign = 'center'; ctx.fillText(`${withMoney ? '¥' : ''}${value}`, x + barW / 2, y - 9);
      ctx.fillStyle = '#7f768b'; ctx.font = '10px system-ui'; ctx.fillText(labels[index], x + barW / 2, height - 17);
    });
  }

  function drawHorizontalBars(canvas, labels, values) {
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    const padding = { left: 52, right: 50, top: 14, bottom: 14 };
    const max = Math.max(...values) * 1.12;
    const rowH = (height - padding.top - padding.bottom) / values.length;
    values.forEach((value, index) => {
      const y = padding.top + index * rowH + rowH * .2;
      const h = rowH * .55;
      const w = (width - padding.left - padding.right) * value / max;
      ctx.fillStyle = '#756c83'; ctx.font = '10px system-ui'; ctx.textAlign = 'right'; ctx.fillText(labels[index], padding.left - 10, y + h * .72);
      ctx.fillStyle = 'rgba(143,114,216,.11)'; ctx.beginPath(); ctx.roundRect(padding.left, y, width - padding.left - padding.right, h, 8); ctx.fill();
      const gradient = ctx.createLinearGradient(padding.left, 0, padding.left + w, 0); gradient.addColorStop(0, '#c7b4f0'); gradient.addColorStop(1, '#8468cd');
      ctx.fillStyle = gradient; ctx.beginPath(); ctx.roundRect(padding.left, y, w, h, 8); ctx.fill();
      ctx.fillStyle = '#55465f'; ctx.font = '700 9px system-ui'; ctx.textAlign = 'left'; ctx.fillText(`¥${Math.round(value)}`, padding.left + w + 7, y + h * .72);
    });
  }

  function initPetals() {
    const canvas = $('#petalCanvas');
    const ctx = canvas.getContext('2d');
    let petals = [];
    function resize() {
      canvas.width = window.innerWidth * Math.min(devicePixelRatio || 1, 2);
      canvas.height = window.innerHeight * Math.min(devicePixelRatio || 1, 2);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(Math.min(devicePixelRatio || 1, 2), 0, 0, Math.min(devicePixelRatio || 1, 2), 0, 0);
      petals = Array.from({ length: window.innerWidth < 700 ? 22 : 42 }, () => createPetal(true));
    }
    function createPetal(initial = false) {
      return { x: Math.random() * window.innerWidth, y: initial ? Math.random() * window.innerHeight : -30, r: 4 + Math.random() * 8, vy: .18 + Math.random() * .55, vx: -.35 + Math.random() * .7, spin: Math.random() * Math.PI * 2, vs: -.025 + Math.random() * .05, alpha: .22 + Math.random() * .43, pink: Math.random() > .42, petalType: Math.random() > .72 ? 'heart' : 'ellipse' };
    }
    function frame() {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      petals.forEach((p, i) => {
        p.y += p.vy; p.x += p.vx + Math.sin(p.spin) * .18; p.spin += p.vs;
        if (p.y > window.innerHeight + 20 || p.x < -20 || p.x > window.innerWidth + 20) petals[i] = createPetal(false);
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.spin); ctx.globalAlpha = p.alpha; ctx.fillStyle = p.pink ? '#eda8d6' : '#a889ea';
        ctx.shadowColor = p.pink ? 'rgba(237,168,214,.35)' : 'rgba(168,137,234,.35)'; ctx.shadowBlur = 8;
        ctx.beginPath();
        if (p.petalType === 'heart') { ctx.moveTo(0, p.r * .55); ctx.bezierCurveTo(-p.r, -p.r * .25, -p.r * .45, -p.r, 0, -p.r * .35); ctx.bezierCurveTo(p.r * .45, -p.r, p.r, -p.r * .25, 0, p.r * .55); }
        else { ctx.ellipse(0, 0, p.r * .55, p.r, 0, 0, Math.PI * 2); }
        ctx.fill(); ctx.restore();
      });
      requestAnimationFrame(frame);
    }
    resize();
    window.addEventListener('resize', debounce(resize, 180));
    frame();
  }

  function showToast(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove('show'), 2200);
  }

  function debounce(fn, delay) {
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }

  loadData();
})();
