import api from '../api/axios';

// Opens a protected file in a new tab. The tab is opened straight away (so the browser does not
// block it as a pop-up) and filled once the file has arrived with the login token.
export default async function openFile(path) {
  const tab = window.open('', '_blank');
  try {
    const { data } = await api.get(path, { responseType: 'blob' });
    const url = URL.createObjectURL(data);
    if (tab) tab.location.href = url; else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
  } catch (err) {
    if (tab) tab.close();
    alert(err.response?.status === 404 ? 'That file is missing on the server - please ask admin to upload it again.' : 'Could not open the file.');
  }
}
