function selectExportStudents(session, ids) {
  if(session.students.some(st=>st.practice))session={...session,students:session.students.filter(st=>!st.practice)};
  if (ids === undefined) return session;
  const invalid = () => { throw Object.assign(new Error('Select at least one student from this class.'), {status:400}); };
  if (typeof ids === 'string') { try { ids = JSON.parse(ids); } catch { invalid(); } }
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')) invalid();
  const selected = new Set(ids), known = new Set(session.students.map(s => s.id));
  if ([...selected].some(id => !known.has(id))) invalid();
  return {...session, students:session.students.filter(s => selected.has(s.id))};
}
module.exports = {selectExportStudents};
