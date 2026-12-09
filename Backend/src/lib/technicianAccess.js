import Company from '../models/Company.js';

export function dataCompanyIdOf(company) {
  const shared = company?.sharedDatabaseConfig?.sharedFrom?.companyId || company?.sharedDatabaseId;
  return shared ? String(shared) : String(company?._id || '');
}

export async function resolveTechnicianContext(sessionCompanyId, username, technicianName) {
  const sessionCompany = await Company.findById(sessionCompanyId);
  if (!sessionCompany) return null;
  const dataId = dataCompanyIdOf(sessionCompany);
  const owner = String(sessionCompany._id) === dataId
    ? sessionCompany
    : await Company.findById(dataId);
  const techCompany = owner || sessionCompany;
  const technician = (techCompany.technicians || []).find((tech) => {
    const sameUser = String(tech?.portalUsername || '') === String(username || '');
    const sameName = String(tech?.name || '').trim().toUpperCase() === String(technicianName || '').trim().toUpperCase();
    return sameUser && sameName && tech?.pinHash;
  });
  if (!technician) return null;
  return {
    sessionCompany,
    dataCompanyId: techCompany._id,
    technicianName: String(technician.name || '').trim().toUpperCase(),
    username: String(technician.portalUsername || '')
  };
}
