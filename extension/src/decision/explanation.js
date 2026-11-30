/**
 * Şablon Tabanlı Türkçe Öneri Gerekçesi Üreticisi.
 *
 * Kurallar:
 * - Serbest metin üretimi (LLM) kullanılmaz; önceden tanımlanmış deterministik şablonlar kullanılır.
 * - Yapay zekâ (harici) puanlaması ile yerel faktör açıklaması birbirinden açıkça ayrılır.
 * - Modelin üretmediği bir gerekçe, model tarafından üretilmiş gibi ASLA sunulmaz.
 * - Gerçekte kullanılmayan veya pasif olan bir faktör ASLA gerekçe olarak gösterilmez.
 * - Eşitlik bozma kuralı belirleyici olduysa kullanıcıya anlaşılır biçimde belirtilir.
 */

function tieBreakPhraseTr(tieBreakInfo) {
  if (!tieBreakInfo?.hadTie) return '';
  switch (tieBreakInfo.rule) {
    case 'session_interest':
      return 'mevcut oturumdaki ilgin daha yüksek olduğu için';
    case 'last_viewed_at':
      return 'en son incelediğin aday olduğu için';
    case 'candidate_id':
      return 'deterministik sıralama kuralıyla';
    default:
      return '';
  }
}

function buildContextTags(winnerResult, snapshot) {
  const { factorScores, effectiveWeights } = winnerResult;
  const tags = [];

  if ((effectiveWeights.weatherFit || 0) > 0 && (factorScores.weatherFit || 0) >= 0.65 && snapshot.weather) {
    const t = snapshot.weather.temperatureC;
    if (snapshot.weather.isRainy && t <= 15) {
      tags.push('serin ve yağışlı hava bağlamına uygun');
    } else if (t <= 13) {
      tags.push('soğuk hava bağlamına uygun');
    } else if (t >= 27) {
      tags.push('sıcak havada hafif bir seçenek');
    } else if (snapshot.weather.isRainy) {
      tags.push('yağışlı hava bağlamına uygun');
    }
  }

  if ((effectiveWeights.pastPreference || 0) > 0 && (factorScores.pastPreference || 0) >= 0.55) {
    tags.push('geçmiş sipariş tercihlerinle uyumlu');
  }

  return tags;
}

export function buildExplanation(winnerResult, snapshot, meta = {}) {
  const { usedExternalModel = false, tieBreakInfo = null } = meta;

  // 1) Harici yapay zekâ puanlaması kullanıldıysa (model serbest gerekçe üretmez; şablon dürüstçe sunar)
  if (usedExternalModel) {
    const tiePhrase = tieBreakPhraseTr(tieBreakInfo);
    const contextTags = buildContextTags(winnerResult, snapshot);

    if (tieBreakInfo?.hadTie && tiePhrase) {
      const base = `İncelediğin adaylar arasında en yüksek yapay zekâ uygunluk puanını paylaşan ${tieBreakInfo.tiedCount} yemek içinden, ${tiePhrase} öne çıktı.`;
      return contextTags.length > 0 ? `${base} (Bağlam: ${contextTags[0]}.)` : base;
    }

    const base = 'İncelediğin sınırlı aday havuzunda yapay zekâ puanlamasına göre en yüksek uygunluk puanını aldı.';
    return contextTags.length > 0 ? `${base} (Bağlam: ${contextTags[0]}.)` : base;
  }

  // 2) Yerel deterministik motor kullanıldıysa: yalnızca gerçekten aktif ve etkili yerel faktörleri belirt
  const { factorScores, effectiveWeights } = winnerResult;
  const reasons = [];

  if ((effectiveWeights.sessionInterest || 0) > 0 && (factorScores.sessionInterest || 0) >= 0.45) {
    reasons.push('bu oturumda en çok ilgilendiğin yemeklerden biri');
  }

  if ((effectiveWeights.pastPreference || 0) > 0 && (factorScores.pastPreference || 0) >= 0.55) {
    reasons.push('geçmiş sipariş tercihlerinle uyumlu');
  }

  if ((effectiveWeights.weatherFit || 0) > 0 && (factorScores.weatherFit || 0) >= 0.65 && snapshot.weather) {
    const t = snapshot.weather.temperatureC;
    if (snapshot.weather.isRainy && t <= 15) {
      reasons.push('serin ve yağışlı havaya uygun');
    } else if (t <= 13) {
      reasons.push('soğuk havaya uygun');
    } else if (t >= 27) {
      reasons.push('sıcak havada hafif bir seçenek');
    } else if (snapshot.weather.isRainy) {
      reasons.push('yağışlı havaya uygun');
    }
  }

  if (
    reasons.length < 2 &&
    (effectiveWeights.timeOfDayFit || 0) > 0 &&
    (factorScores.timeOfDayFit || 0) >= 0.72 &&
    snapshot.timeOfDay
  ) {
    const periodMap = {
      morning: 'sabah saatleri için uygun',
      lunch: 'öğle öğünü için dengeli bir tercih',
      afternoon: 'günün bu saati için pratik bir seçim',
      dinner: 'akşam yemeği için ideal',
      late_night: 'gece saatleri için uygun',
    };
    const phrase = periodMap[snapshot.timeOfDay.period];
    if (phrase) reasons.push(phrase);
  }

  if (
    reasons.length < 2 &&
    (effectiveWeights.priceFit || 0) > 0 &&
    (factorScores.priceFit || 0) >= 0.75
  ) {
    reasons.push('geçmiş bütçe aralığınla uyumlu');
  }

  let sentence;
  if (reasons.length === 0) {
    sentence = 'İncelediğin adaylar arasında en dengeli uygunluk puanına sahip seçenek.';
  } else {
    const topTwo = reasons.slice(0, 2);
    sentence =
      topTwo.length === 1
        ? `${capitalizeFirst(topTwo[0])}.`
        : `${capitalizeFirst(topTwo[0])} ve ${topTwo[1]}.`;
  }

  // Eşitlik bozma belirleyici olduysa ekle
  if (tieBreakInfo?.hadTie) {
    const tiePhrase = tieBreakPhraseTr(tieBreakInfo);
    if (tiePhrase) {
      sentence += ` Eşit puanlı ${tieBreakInfo.tiedCount} aday arasından ${tiePhrase} seçildi.`;
    }
  }

  return sentence;
}

function capitalizeFirst(str) {
  if (!str) return '';
  return str[0].toLocaleUpperCase('tr-TR') + str.slice(1);
}
