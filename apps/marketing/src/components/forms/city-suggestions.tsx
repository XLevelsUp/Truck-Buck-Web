/** City names offered by the browser while typing; any other city can still be typed. */
export function CitySuggestions({ id, cities }: { id: string; cities: string[] }) {
  return (
    <datalist id={id}>
      {cities.map((city) => (
        <option key={city} value={city} />
      ))}
    </datalist>
  );
}
