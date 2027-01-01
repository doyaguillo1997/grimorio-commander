const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function slugifyLocal(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
}

export function createIamPanelController({
  iamEls,
  getCurrentUser,
  fetchWorkspaces,
  fetchAccountMembers,
  fetchOrganizationProfile,
  updateOrganizationProfile,
  checkOrganizationSlug,
  getActiveWorkspaceUid,
  setActiveWorkspaceUid,
  updateAccountMemberRole,
  removeAccountMember,
  onWorkspaceRevoked,
}) {
  let currentOrgIsStore = false;
  let slugManuallyEdited = false;
  let slugDebounceTimer = null;
  let slugCheckSeq = 0;
  let lastSlugCheck = null;

  function setSlugHint(msg = '', tone = '') {
    if (!iamEls.orgSlugHint) return;
    iamEls.orgSlugHint.textContent = msg || '';
    iamEls.orgSlugHint.classList.toggle('is-ok', tone === 'ok');
    iamEls.orgSlugHint.classList.toggle('is-err', tone === 'err');
    iamEls.orgSlugHint.classList.toggle('is-pending', tone === 'pending');
  }

  async function runSlugValidation(rawSlug, { auto = false } = {}) {
    const candidate = String(rawSlug || '').trim().toLowerCase();
    if (!candidate) {
      lastSlugCheck = null;
      setSlugHint('');
      return null;
    }
    if (candidate.length < 3 || candidate.length > 64 || !SLUG_RE.test(candidate)) {
      const invalid = {
        slug: candidate,
        valid: false,
        available: false,
        reason: 'Usa 3-64 letras minúsculas, números y guiones.',
      };
      lastSlugCheck = invalid;
      setSlugHint(invalid.reason, 'err');
      return invalid;
    }
    if (typeof checkOrganizationSlug !== 'function') {
      const fallback = { slug: candidate, valid: true, available: true };
      lastSlugCheck = fallback;
      setSlugHint(auto ? 'Slug generado automáticamente (puedes editarlo)' : '', auto ? 'ok' : '');
      return fallback;
    }
    const seq = ++slugCheckSeq;
    setSlugHint('Comprobando disponibilidad…', 'pending');
    const res = await checkOrganizationSlug(candidate, iamEls.orgName?.value.trim() || '');
    if (seq !== slugCheckSeq) return lastSlugCheck;
    if (!res?.ok) {
      setSlugHint('');
      return null;
    }
    if (res.valid && !res.available && auto && !slugManuallyEdited && res.suggestedSlug) {
      if (iamEls.orgSlug) iamEls.orgSlug.value = res.suggestedSlug;
      lastSlugCheck = { slug: res.suggestedSlug, valid: true, available: true };
      setSlugHint('Slug generado automáticamente · Disponible (puedes editarlo)', 'ok');
      return lastSlugCheck;
    }
    lastSlugCheck = res;
    if (!res.valid) {
      setSlugHint(res.reason || 'Slug inválido o reservado.', 'err');
    } else if (!res.available) {
      const msg = res.suggestedSlug
        ? `Ya está en uso. Prueba: ${res.suggestedSlug}`
        : res.reason || 'Ese slug público ya está en uso.';
      setSlugHint(msg, 'err');
    } else {
      setSlugHint(
        auto ? 'Slug generado automáticamente · Disponible (puedes editarlo)' : 'Slug disponible ✓',
        'ok'
      );
    }
    return res;
  }

  function scheduleSlugValidation(rawSlug, opts = {}) {
    if (slugDebounceTimer) clearTimeout(slugDebounceTimer);
    slugDebounceTimer = setTimeout(() => {
      slugDebounceTimer = null;
      runSlugValidation(rawSlug, opts);
    }, 280);
  }

  function showOrgStatus(msg = '', isError = true) {
    if (!iamEls.orgStatusMsg) return;
    if (!msg) {
      iamEls.orgStatusMsg.textContent = '';
      iamEls.orgStatusMsg.classList.add('hidden');
      return;
    }
    iamEls.orgStatusMsg.textContent = msg;
    iamEls.orgStatusMsg.classList.toggle('iam-ok', !isError);
    iamEls.orgStatusMsg.classList.remove('hidden');
  }

  function renderOrgProfile(org) {
    if (!iamEls.orgForm || !org) return;
    if (slugDebounceTimer) {
      clearTimeout(slugDebounceTimer);
      slugDebounceTimer = null;
    }
    currentOrgIsStore = Boolean(org.storeActivated);

    if (iamEls.orgProfileTitle) {
      iamEls.orgProfileTitle.textContent = currentOrgIsStore
        ? 'Perfil público de tienda'
        : 'Perfil público de organizador';
    }
    if (iamEls.orgProfileSubtitle) {
      iamEls.orgProfileSubtitle.textContent = currentOrgIsStore
        ? 'Necesario para aparecer en el buscador de jugadores'
        : 'Así te verán los jugadores al buscar tus torneos';
    }
    if (iamEls.orgNameLabel) {
      iamEls.orgNameLabel.textContent = currentOrgIsStore ? 'Nombre comercial' : 'Nombre público';
    }
    if (iamEls.orgName) {
      iamEls.orgName.value = org.name || '';
      iamEls.orgName.placeholder = currentOrgIsStore ? 'Ej. La Forja del Dado' : 'Ej. Jose Doyague';
    }
    if (iamEls.orgSlug) {
      iamEls.orgSlug.placeholder = currentOrgIsStore ? 'ej. la-forja-del-dado' : 'ej. jose-doyague';
      if (org.slug) {
        iamEls.orgSlug.value = org.slug;
        slugManuallyEdited = true;
        lastSlugCheck = { slug: org.slug, valid: true, available: true };
        setSlugHint('Slug actual activo', 'ok');
      } else {
        const autoSlug = org.suggestedSlug || slugifyLocal(org.name || '');
        iamEls.orgSlug.value = autoSlug;
        slugManuallyEdited = false;
        lastSlugCheck = org.suggestedSlug
          ? { slug: org.suggestedSlug, valid: true, available: true }
          : null;
        setSlugHint(
          autoSlug ? 'Slug generado automáticamente · Disponible (puedes editarlo)' : '',
          autoSlug ? 'ok' : ''
        );
      }
    }
    if (iamEls.orgTypeOptStore) {
      iamEls.orgTypeOptStore.hidden = !currentOrgIsStore;
      iamEls.orgTypeOptStore.disabled = !currentOrgIsStore;
    }
    if (iamEls.orgType) {
      if (currentOrgIsStore) {
        iamEls.orgType.value = 'store';
        iamEls.orgType.disabled = true;
      } else {
        iamEls.orgType.disabled = false;
        iamEls.orgType.value = org.type === 'club' ? 'club' : 'organizer';
      }
    }
    if (iamEls.orgCity) iamEls.orgCity.value = org.city || '';
    if (iamEls.orgZone) iamEls.orgZone.value = org.zoneCode || '';
    if (iamEls.orgListed) {
      iamEls.orgListed.checked = org.slug ? Boolean(org.listed) : org.allowInPublicDirectory !== false;
    }
  }

  function showIamStatus(msg = '', isError = true) {
    if (!iamEls.statusMsg) return;
    if (!msg) {
      iamEls.statusMsg.textContent = '';
      iamEls.statusMsg.classList.add('hidden');
      return;
    }
    iamEls.statusMsg.textContent = msg;
    iamEls.statusMsg.classList.toggle('iam-ok', !isError);
    iamEls.statusMsg.classList.remove('hidden');
  }

  function renderIamMembers(members = []) {
    if (!iamEls.membersList) return;
    iamEls.membersList.textContent = '';
    if (members.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'iam-empty field-hint';
      empty.textContent = 'Solo tú tienes acceso a tu cuenta.';
      iamEls.membersList.appendChild(empty);
      return;
    }
    for (const m of members) {
      const li = document.createElement('li');
      li.className = 'iam-member-row';

      const info = document.createElement('div');
      info.className = 'iam-member-info';
      const emailEl = document.createElement('span');
      emailEl.className = 'iam-member-email';
      emailEl.textContent = m.email || '';
      info.appendChild(emailEl);

      const actions = document.createElement('div');
      actions.className = 'iam-member-actions';

      const sel = document.createElement('select');
      sel.className = 'mac-select iam-role-mini';
      sel.setAttribute('aria-label', `Permisos de ${m.email || 'colaborador'}`);
      for (const [val, label] of [
        ['viewer', 'Solo lectura'],
        ['editor', 'Editor'],
      ]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (m.role === val) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', async () => {
        const res = await updateAccountMemberRole(m.id, sel.value);
        if (!res.ok) {
          showIamStatus(res.error || 'No se pudo cambiar el rol.', true);
          await refreshIamPanel();
        } else {
          showIamStatus(`Permisos actualizados para ${m.email}.`, false);
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mac-btn mac-btn-secondary mac-btn-sm';
      delBtn.textContent = 'Revocar';
      delBtn.addEventListener('click', async () => {
        const res = await removeAccountMember(m.id);
        if (!res.ok) {
          showIamStatus(res.error || 'No se pudo revocar el acceso.', true);
        } else {
          showIamStatus(`Acceso revocado para ${m.email}.`, false);
          await refreshIamPanel();
        }
      });

      actions.appendChild(sel);
      actions.appendChild(delBtn);
      li.appendChild(info);
      li.appendChild(actions);
      iamEls.membersList.appendChild(li);
    }
  }

  async function refreshIamPanel() {
    const user = getCurrentUser();
    if (!user) return;
    showIamStatus('');
    showOrgStatus('');

    const [workspaces, membersRes, orgProfile] = await Promise.all([
      fetchWorkspaces(),
      fetchAccountMembers(),
      typeof fetchOrganizationProfile === 'function' ? fetchOrganizationProfile() : Promise.resolve(null),
    ]);
    renderOrgProfile(orgProfile);

    if (iamEls.workspaceWrap && iamEls.workspaceSelect) {
      iamEls.workspaceSelect.textContent = '';
      const currentOrgId = getActiveWorkspaceUid();
      if (
        currentOrgId &&
        !workspaces.some((ws) => !ws.isOwn && (ws.organizationId || ws.ownerUid) === currentOrgId)
      ) {
        setActiveWorkspaceUid('');
        showIamStatus('Ya no tienes acceso a la organización compartida anterior; volviste a tu cuenta.', true);
        onWorkspaceRevoked?.();
      }
      const hasShared = workspaces.length > 1;
      iamEls.workspaceWrap.classList.toggle('hidden', !hasShared);
      const activeOrgId = getActiveWorkspaceUid();
      let activeWs = null;
      for (const ws of workspaces) {
        const wsId = ws.organizationId || ws.ownerUid || '';
        const opt = document.createElement('option');
        opt.value = ws.isOwn ? '' : wsId;
        const roleTag = ws.isOwn ? 'Propietario' : ws.role === 'editor' ? 'Editor' : 'Solo lectura';
        opt.textContent = `${ws.isOwn ? 'Mi cuenta' : ws.name || ws.ownerName || ws.ownerEmail} (${roleTag})`;
        if ((ws.isOwn && !activeOrgId) || (!ws.isOwn && wsId === activeOrgId)) {
          opt.selected = true;
          activeWs = ws;
        }
        iamEls.workspaceSelect.appendChild(opt);
      }
      if (iamEls.workspaceHint) {
        if (activeWs && !activeWs.isOwn) {
          iamEls.workspaceHint.textContent = `Operando en la organización compartida de ${activeWs.ownerEmail || activeWs.name || activeWs.ownerName} como ${activeWs.role === 'editor' ? 'editor' : 'solo lectura'}.`;
          iamEls.workspaceHint.classList.remove('hidden');
        } else {
          iamEls.workspaceHint.textContent = '';
          iamEls.workspaceHint.classList.add('hidden');
        }
      }
    }

    renderIamMembers(membersRes.members || []);
  }

  if (iamEls.orgName && iamEls.orgSlug) {
    iamEls.orgName.addEventListener('input', () => {
      if (slugManuallyEdited) return;
      const gen = slugifyLocal(iamEls.orgName.value);
      iamEls.orgSlug.value = gen;
      scheduleSlugValidation(gen, { auto: true });
    });
    iamEls.orgSlug.addEventListener('input', () => {
      const raw = iamEls.orgSlug.value.trim().toLowerCase();
      slugManuallyEdited = Boolean(raw);
      scheduleSlugValidation(raw, { auto: false });
    });
  }

  if (iamEls.orgForm && typeof updateOrganizationProfile === 'function') {
    iamEls.orgForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showOrgStatus('');
      if (slugDebounceTimer) {
        clearTimeout(slugDebounceTimer);
        slugDebounceTimer = null;
      }
      let slugVal = iamEls.orgSlug?.value.trim().toLowerCase() || '';
      if (!slugVal && iamEls.orgName?.value.trim()) {
        slugVal = slugifyLocal(iamEls.orgName.value);
        if (iamEls.orgSlug) iamEls.orgSlug.value = slugVal;
      }
      if (slugVal) {
        if (!lastSlugCheck || lastSlugCheck.slug !== slugVal) {
          await runSlugValidation(slugVal, { auto: !slugManuallyEdited });
          slugVal = iamEls.orgSlug?.value.trim().toLowerCase() || slugVal;
        }
        if (lastSlugCheck && (!lastSlugCheck.valid || !lastSlugCheck.available)) {
          showOrgStatus(
            lastSlugCheck.reason || 'El slug público no es válido o ya está en uso.',
            true
          );
          return;
        }
      }
      const selectedType = currentOrgIsStore
        ? 'store'
        : iamEls.orgType?.value === 'club'
          ? 'club'
          : 'organizer';
      const patch = {
        name: iamEls.orgName?.value.trim() || '',
        slug: slugVal || null,
        type: selectedType,
        city: iamEls.orgCity?.value.trim() || '',
        zoneCode: iamEls.orgZone?.value.trim() || '',
        listed: Boolean(iamEls.orgListed?.checked),
      };
      const res = await updateOrganizationProfile(patch);
      if (!res.ok) {
        showOrgStatus(res.error || 'No se pudo guardar el perfil público.', true);
        return;
      }
      renderOrgProfile(res.organization);
      showOrgStatus('Perfil público guardado.', false);
    });
  }

  return {
    showIamStatus,
    showOrgStatus,
    renderIamMembers,
    refreshIamPanel,
  };
}
