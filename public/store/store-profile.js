export function createStoreProfileController({
  els,
  fetchStoreVerification,
  updateStoreProfile,
  requestGooglePhoneVerification,
  confirmGooglePhoneVerification,
  requestDomainEmailVerification,
  confirmDomainEmailVerification,
  startSocialDmVerification,
  submitSocialDmVerification,
  onStoreUpdated,
  showToast,
}) {
  let currentStore = null;
  let latestRequest = null;
  let activeMethod = 'google_phone';
  let activePhoneReqId = '';
  let activeDomainReqId = '';
  let activeSocialReqId = '';

  function setVerifyTab(method) {
    activeMethod = ['google_phone', 'domain_email', 'social_dm'].includes(method)
      ? method
      : 'google_phone';
    document.querySelectorAll('[data-verify-tab]').forEach((btn) => {
      const isAct = btn.dataset.verifyTab === activeMethod;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
    els.spPanelPhone?.classList.toggle('hidden', activeMethod !== 'google_phone');
    els.spPanelDomain?.classList.toggle('hidden', activeMethod !== 'domain_email');
    els.spPanelSocial?.classList.toggle('hidden', activeMethod !== 'social_dm');
  }

  function showHint(el, msg = '', isError = false) {
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('hidden', !msg);
    el.classList.toggle('is-error', Boolean(msg && isError));
  }

  function renderMilestoneState(level) {
    const order = { unverified: 0, owner_verified: 1, business_verified: 2, payouts_enabled: 3 };
    const tier = order[level] ?? 0;
    els.spStep0?.classList.toggle('is-done', tier >= 0);
    els.spStep1?.classList.toggle('is-done', tier >= 1);
    els.spStep1?.classList.toggle('is-active', tier === 0);
  }

  function renderStoreView(store, reqDoc) {
    currentStore = store || null;
    latestRequest = reqDoc || null;
    if (!currentStore) return;

    const progressPct = Number(currentStore.progressPct ?? 25);
    const level = currentStore.verificationLevel || 'unverified';
    const status = currentStore.verificationStatus || 'none';
    const tier = level === 'payouts_enabled' ? 3 : level === 'business_verified' ? 2 : level === 'owner_verified' ? 1 : 0;

    if (els.spStoreName) els.spStoreName.textContent = currentStore.name || 'Tu tienda';
    if (els.spVerifyBadge) {
      els.spVerifyBadge.textContent =
        currentStore.verificationBadgeLabel ||
        (tier >= 1 ? `Tienda verificada · Tier ${tier}` : 'Tienda sin verificar · Tier 0');
      els.spVerifyBadge.className = `badge ${tier >= 1 ? 'badge-pos' : 'badge-neutral'}`;
    }
    if (els.spProgressPct) {
      els.spProgressPct.textContent =
        tier >= 1
          ? `Nivel ${tier} · Verificada (${progressPct}%)`
          : `Nivel 0 · Sin verificar (${progressPct}%)`;
    }
    if (els.spProgressBar) els.spProgressBar.style.width = `${progressPct}%`;
    if (els.storeProgressPill) {
      els.storeProgressPill.textContent = tier >= 1 ? `Nivel ${tier} ✓` : 'Sin verif.';
      els.storeProgressPill.className = `count-pill ${tier >= 1 ? 'is-verified' : 'is-unverified'}`;
    }
    renderMilestoneState(level);

    // Status banner for Level 1
    if (els.spVerifyStatusBanner) {
      let bannerText = '';
      let bannerKind = '';
      if (tier >= 1) {
        const methodLabels = {
          google_phone: 'Teléfono oficial',
          domain_email: 'Correo con dominio propio',
          social_dm: 'Mensaje directo en redes sociales',
        };
        bannerText = `Titularidad verificada (Nivel 1 · ${methodLabels[currentStore.verificationMethod] || 'aprobada'}).`;
        bannerKind = 'is-ok';
      } else if (status === 'pending_review') {
        bannerText = 'Tu solicitud de verificación Nivel 1 está en revisión o esperando confirmación de código.';
        bannerKind = 'is-pending';
      } else if (status === 'rejected') {
        bannerText = `Solicitud rechazada${currentStore.verificationRejectionReason ? `: ${currentStore.verificationRejectionReason}` : ''}. Puedes volver a intentarlo con cualquiera de las 3 vías.`;
        bannerKind = 'is-error';
      } else {
        bannerText = 'Tu perfil de tienda todavía no está verificado (Nivel 0). Elige cualquiera de las 3 vías abajo para verificar tu titularidad.';
        bannerKind = 'is-pending';
      }
      els.spVerifyStatusBanner.textContent = bannerText;
      els.spVerifyStatusBanner.className = `sp-status-banner ${bannerKind}`;
    }

    // Hydrate active request IDs if still open
    if (latestRequest && ['code_sent', 'code_generated', 'pending_review'].includes(latestRequest.status)) {
      if (latestRequest.method === 'google_phone') {
        activePhoneReqId = latestRequest.id;
        els.spPhoneConfirmBox?.classList.remove('hidden');
        if (els.spPhoneInput && latestRequest.payload?.phone) els.spPhoneInput.value = latestRequest.payload.phone;
        if (els.spMapsUrl && latestRequest.payload?.googleMapsUrl) els.spMapsUrl.value = latestRequest.payload.googleMapsUrl;
      } else if (latestRequest.method === 'domain_email') {
        activeDomainReqId = latestRequest.id;
        els.spDomainConfirmBox?.classList.remove('hidden');
        if (els.spDomainWebsite && latestRequest.payload?.websiteUrl) els.spDomainWebsite.value = latestRequest.payload.websiteUrl;
        if (els.spDomainEmail && latestRequest.payload?.email) els.spDomainEmail.value = latestRequest.payload.email;
      } else if (latestRequest.method === 'social_dm') {
        activeSocialReqId = latestRequest.id;
        if (latestRequest.verificationCode && els.spSocialCode) {
          els.spSocialCode.textContent = latestRequest.verificationCode;
          els.spSocialCodeBox?.classList.remove('hidden');
        }
        if (els.spSocialPlatform && latestRequest.payload?.platform) {
          els.spSocialPlatform.value = latestRequest.payload.platform;
        }
        if (els.spSocialHandle && latestRequest.payload?.handle) {
          els.spSocialHandle.value = latestRequest.payload.handle;
        }
      }
    }

    // Commercial profile edit form
    const addr = currentStore.address || {};
    if (els.spEditName) els.spEditName.value = currentStore.name || '';
    if (els.spEditStreet) els.spEditStreet.value = addr.street || '';
    if (els.spEditPostal) els.spEditPostal.value = addr.postalCode || '';
    if (els.spEditCity) els.spEditCity.value = addr.city || '';
    if (els.spEditProvince) els.spEditProvince.value = addr.province || '';
    if (els.spEditCountry) els.spEditCountry.value = addr.country || 'España';
    if (els.spEditAllowDir) els.spEditAllowDir.checked = currentStore.allowInPublicDirectory !== false;
  }

  async function refreshStoreProfile() {
    const res = await fetchStoreVerification();
    if (res.ok && res.store) {
      renderStoreView(res.store, res.latestRequest);
      onStoreUpdated?.(res.store);
    }
  }

  // Bind tab switches
  document.querySelectorAll('[data-verify-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setVerifyTab(btn.dataset.verifyTab));
  });

  // Path 1: Google Phone
  els.btnSpPhoneReq?.addEventListener('click', async () => {
    showHint(els.spPhoneHint, '');
    const phone = els.spPhoneInput?.value.trim() || '';
    const googleMapsUrl = els.spMapsUrl?.value.trim() || '';
    if (!phone) {
      showHint(els.spPhoneHint, 'Introduce el teléfono público de la tienda.', true);
      els.spPhoneInput?.focus();
      return;
    }
    els.btnSpPhoneReq.disabled = true;
    try {
      const res = await requestGooglePhoneVerification({ phone, googleMapsUrl });
      if (!res.ok) {
        showHint(els.spPhoneHint, res.error, true);
        return;
      }
      activePhoneReqId = res.request?.id || '';
      els.spPhoneConfirmBox?.classList.remove('hidden');
      const deliveryMsg = res.delivery?.delivered
        ? 'Código SMS enviado. Introdúcelo abajo para completar la verificación.'
        : `Solicitud registrada para revisión manual (${res.delivery?.setupHint || 'SMS pendiente de configurar'}).${res.simulatedCode ? ` Código de pruebas: ${res.simulatedCode}` : ''}`;
      showHint(els.spPhoneHint, deliveryMsg, false);
      showToast('Solicitud de verificación por teléfono registrada.');
      await refreshStoreProfile();
    } finally {
      els.btnSpPhoneReq.disabled = false;
    }
  });

  els.btnSpPhoneConfirm?.addEventListener('click', async () => {
    const code = els.spPhoneCode?.value.trim() || '';
    if (!activePhoneReqId || !code) {
      showHint(els.spPhoneHint, 'Introduce el código de 6 dígitos.', true);
      return;
    }
    els.btnSpPhoneConfirm.disabled = true;
    try {
      const res = await confirmGooglePhoneVerification({ requestId: activePhoneReqId, code });
      if (!res.ok) {
        showHint(els.spPhoneHint, res.error, true);
        return;
      }
      if (els.spPhoneCode) els.spPhoneCode.value = '';
      showHint(els.spPhoneHint, '¡Teléfono verificado! Nivel 1 completado (50%).', false);
      showToast('Tienda verificada (Nivel 1 · 50%).');
      await refreshStoreProfile();
    } finally {
      els.btnSpPhoneConfirm.disabled = false;
    }
  });

  // Path 2: Domain Email
  els.btnSpDomainReq?.addEventListener('click', async () => {
    showHint(els.spDomainHint, '');
    const websiteUrl = els.spDomainWebsite?.value.trim() || '';
    const email = els.spDomainEmail?.value.trim() || '';
    if (!websiteUrl || !email) {
      showHint(els.spDomainHint, 'Introduce la web oficial y el correo del mismo dominio.', true);
      return;
    }
    els.btnSpDomainReq.disabled = true;
    try {
      const res = await requestDomainEmailVerification({ websiteUrl, email });
      if (!res.ok) {
        showHint(els.spDomainHint, res.error, true);
        return;
      }
      activeDomainReqId = res.request?.id || '';
      els.spDomainConfirmBox?.classList.remove('hidden');
      const deliveryMsg = res.delivery?.delivered
        ? 'Código enviado a tu correo de dominio. Introdúcelo abajo para verificar automáticamente.'
        : `Solicitud registrada (${res.delivery?.setupHint || 'Email transaccional pendiente de configurar'}).${res.simulatedCode ? ` Código de pruebas: ${res.simulatedCode}` : ''}`;
      showHint(els.spDomainHint, deliveryMsg, false);
      showToast('Solicitud de verificación por dominio registrada.');
      await refreshStoreProfile();
    } finally {
      els.btnSpDomainReq.disabled = false;
    }
  });

  els.btnSpDomainConfirm?.addEventListener('click', async () => {
    const code = els.spDomainCode?.value.trim() || '';
    if (!activeDomainReqId || !code) {
      showHint(els.spDomainHint, 'Introduce el código de 6 dígitos recibido.', true);
      return;
    }
    els.btnSpDomainConfirm.disabled = true;
    try {
      const res = await confirmDomainEmailVerification({ requestId: activeDomainReqId, code });
      if (!res.ok) {
        showHint(els.spDomainHint, res.error, true);
        return;
      }
      if (els.spDomainCode) els.spDomainCode.value = '';
      showHint(els.spDomainHint, '¡Dominio verificado automáticamente! Nivel 1 completado (50%).', false);
      showToast('Tienda verificada (Nivel 1 · 50%).');
      await refreshStoreProfile();
    } finally {
      els.btnSpDomainConfirm.disabled = false;
    }
  });

  // Path 3: Social DM
  els.btnSpSocialGen?.addEventListener('click', async () => {
    showHint(els.spSocialHint, '');
    els.btnSpSocialGen.disabled = true;
    try {
      const res = await startSocialDmVerification({
        platform: els.spSocialPlatform?.value || 'instagram',
        handle: els.spSocialHandle?.value.trim() || '',
      });
      if (!res.ok) {
        showHint(els.spSocialHint, res.error, true);
        return;
      }
      activeSocialReqId = res.request?.id || '';
      if (els.spSocialCode) els.spSocialCode.textContent = res.request?.verificationCode || '';
      els.spSocialCodeBox?.classList.remove('hidden');
      showHint(
        els.spSocialHint,
        'Envía este código por mensaje directo desde la cuenta oficial de tu tienda en Instagram o Facebook y pulsa «He enviado el código por DM».',
        false
      );
    } finally {
      els.btnSpSocialGen.disabled = false;
    }
  });

  els.btnSpSocialCopy?.addEventListener('click', async () => {
    const code = els.spSocialCode?.textContent?.trim() || '';
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      showToast(`Código copiado: ${code}`);
    } catch {
      showToast(`Código: ${code}`);
    }
  });

  els.btnSpSocialSubmit?.addEventListener('click', async () => {
    showHint(els.spSocialHint, '');
    const platform = els.spSocialPlatform?.value || 'instagram';
    const handle = els.spSocialHandle?.value.trim() || '';
    if (!activeSocialReqId) {
      showHint(els.spSocialHint, 'Primero genera tu código temporal.', true);
      return;
    }
    if (!handle) {
      showHint(els.spSocialHint, 'Indica el usuario (@perfil) de tu tienda en la red social.', true);
      els.spSocialHandle?.focus();
      return;
    }
    els.btnSpSocialSubmit.disabled = true;
    try {
      const res = await submitSocialDmVerification({
        requestId: activeSocialReqId,
        platform,
        handle,
      });
      if (!res.ok) {
        showHint(els.spSocialHint, res.error, true);
        return;
      }
      showHint(
        els.spSocialHint,
        'Solicitud enviada a revisión manual. Puedes seguir usando todas las funciones mientras un administrador la aprueba.',
        false
      );
      showToast('Solicitud enviada para revisión.');
      await refreshStoreProfile();
    } finally {
      els.btnSpSocialSubmit.disabled = false;
    }
  });

  // Commercial profile edit form
  els.spEditForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showHint(els.spEditStatus, '');
    const patch = {
      name: els.spEditName?.value.trim() || '',
      address: {
        street: els.spEditStreet?.value.trim() || '',
        postalCode: els.spEditPostal?.value.trim() || '',
        city: els.spEditCity?.value.trim() || '',
        province: els.spEditProvince?.value.trim() || '',
        country: els.spEditCountry?.value.trim() || '',
      },
      allowInPublicDirectory: Boolean(els.spEditAllowDir?.checked),
    };
    if (els.btnSpEditSave) {
      els.btnSpEditSave.disabled = true;
      els.btnSpEditSave.textContent = 'Guardando…';
    }
    try {
      const res = await updateStoreProfile(patch);
      if (!res.ok) {
        showHint(els.spEditStatus, res.error, true);
        return;
      }
      showHint(els.spEditStatus, 'Datos de la tienda actualizados.', false);
      showToast('Datos comerciales guardados.');
      renderStoreView(res.store, latestRequest);
      onStoreUpdated?.(res.store);
    } finally {
      if (els.btnSpEditSave) {
        els.btnSpEditSave.disabled = false;
        els.btnSpEditSave.textContent = 'Guardar datos de tienda';
      }
    }
  });

  return {
    setVerifyTab,
    renderStoreView,
    refreshStoreProfile,
  };
}
