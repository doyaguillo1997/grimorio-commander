export function createIamPanelController({
  iamEls,
  getCurrentUser,
  fetchWorkspaces,
  fetchAccountMembers,
  fetchOrganizationProfile,
  updateOrganizationProfile,
  getActiveWorkspaceUid,
  setActiveWorkspaceUid,
  updateAccountMemberRole,
  removeAccountMember,
  onWorkspaceRevoked,
}) {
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
    if (iamEls.orgName) iamEls.orgName.value = org.name || '';
    if (iamEls.orgSlug) iamEls.orgSlug.value = org.slug || '';
    if (iamEls.orgType) iamEls.orgType.value = org.type || 'store';
    if (iamEls.orgCity) iamEls.orgCity.value = org.city || '';
    if (iamEls.orgZone) iamEls.orgZone.value = org.zoneCode || '';
    if (iamEls.orgListed) iamEls.orgListed.checked = Boolean(org.listed);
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

  if (iamEls.orgForm && typeof updateOrganizationProfile === 'function') {
    iamEls.orgForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showOrgStatus('');
      const patch = {
        name: iamEls.orgName?.value.trim() || '',
        slug: iamEls.orgSlug?.value.trim().toLowerCase() || null,
        type: iamEls.orgType?.value || 'store',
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
