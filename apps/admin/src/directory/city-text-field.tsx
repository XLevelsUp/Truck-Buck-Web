import { type ComponentProps, useId } from "react";

import { TextField } from "@/directory/form-bits";
import { useCities } from "@/hooks/use-cities";

/**
 * A city typed on the keyboard, with the served cities offered. Any other city
 * can be typed too. The database saves known names in the official spelling
 * (Bangalore becomes Bengaluru).
 */
export function CityTextField(props: ComponentProps<typeof TextField>) {
  const listId = useId();
  const cities = useCities();
  return (
    <>
      <TextField {...props} list={listId} />
      <datalist id={listId}>
        {cities.map((city) => (
          <option key={city.slug} value={city.name}>
            {[city.state, ...(city.aliases ?? [])].join(", ")}
          </option>
        ))}
      </datalist>
    </>
  );
}
